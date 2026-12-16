import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AdapterError, type SearchHit } from '../../check/adapters'
import { buildSearchQuery } from '../../check/search-results'
import { createClaudeCliSearchAdapter } from './claude-cli-search'
import { readSearchStream } from './claude-cli-search-events'

// The tests that start real processes. A fake spawn cannot show the order in which a `.cmd` shim's process tree is
// ended: `cmd.exe` must still be alive when `taskkill /T` walks the tree, or the program it started survives. So each
// runs a scratch `claude.cmd` that starts a node script printing part of a recorded stream and then hanging, through
// the real launch plan and the real spawn, and checks that the grandchild is gone and the working folder removed.

const QUERY = buildSearchQuery('The Eiffel Tower is about 330 metres tall.')

const GOOD = readFileSync(new URL('./fixtures/claude-cli-search/good.jsonl', import.meta.url), 'utf8')
const GOOD_LINES = GOOD.split('\n').filter((line) => line.trim() !== '')

/** The recorded lines up to and including the tool result: what the program has printed when the search is done. */
const UNTIL_TOOL_RESULT = GOOD_LINES.slice(0, GOOD_LINES.findIndex((line) => line.includes('"type":"tool_result"')) + 1).join('\n') + '\n'

let scratch: string | null = null
let grandchild: number | null = null

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(condition: () => boolean, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs
  while (Date.now() < deadline) {
    if (condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return condition()
}

afterEach(() => {
  // A failing run must not leave a hanging process or a folder behind.
  if (grandchild !== null && isAlive(grandchild)) {
    try {
      process.kill(grandchild)
    } catch {
      // Already gone.
    }
  }
  grandchild = null
  if (scratch !== null) rmSync(scratch, { recursive: true, force: true })
  scratch = null
})

interface Shim {
  pidFile: string
  shim: string
  workDir: () => string
  adapter: ReturnType<typeof createClaudeCliSearchAdapter>
}

/** A scratch `claude.cmd` that runs a node script: it writes its pid, prints `output`, and then hangs. */
function shimPrinting(output: string): Shim {
  scratch = mkdtempSync(join(tmpdir(), 'checkfy-search-shim-test-'))
  const pidFile = join(scratch, 'pid.txt')
  const script = join(scratch, 'hang.js')
  const shim = join(scratch, 'claude.cmd')
  writeFileSync(
    script,
    `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))\n` +
      `process.stdout.write(${JSON.stringify(output)})\n` +
      'setInterval(() => {}, 1000)\n'
  )
  writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)

  let workDir = ''
  const adapter = createClaudeCliSearchAdapter(
    { id: 'checkfy-search' },
    {
      // The shim is found through the override, the way a user pins it; the rest is the real spawn and cleanup.
      env: { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, CHECKFY_CLAUDE_PATH: shim },
      fileExists: (path) => path === shim,
      makeWorkDir: async () => {
        workDir = mkdtempSync(join(tmpdir(), 'checkfy-claude-test-'))
        return workDir
      }
    }
  )
  return { pidFile, shim, workDir: () => workDir, adapter }
}

function pidWritten(pidFile: string): boolean {
  return existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== ''
}

describe.runIf(process.platform === 'win32')('createClaudeCliSearchAdapter: a real claude.cmd shim', () => {
  it('ends the program the shim started, and removes the working folder, when the search is aborted', async () => {
    const { pidFile, workDir, adapter } = shimPrinting(GOOD_LINES[0] + '\n')

    const controller = new AbortController()
    const pending = adapter.search(QUERY, { signal: controller.signal, maxResults: 8 }).then(
      () => null,
      (error: unknown) => error
    )

    // The pid file appears once node is running under cmd.exe.
    expect(await until(() => pidWritten(pidFile), 15_000)).toBe(true)
    grandchild = Number(readFileSync(pidFile, 'utf8'))
    expect(isAlive(grandchild)).toBe(true)

    controller.abort()
    const error = await pending

    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).kind).toBe('aborted')
    expect(await until(() => !isAlive(grandchild as number), 3_000)).toBe(true)
    expect(existsSync(workDir())).toBe(false)
  }, 30_000)

  it('resolves with the hits, ends the program that keeps writing, and removes the working folder', async () => {
    const { pidFile, workDir, adapter } = shimPrinting(UNTIL_TOOL_RESULT)
    const expected = readSearchStream(UNTIL_TOOL_RESULT, 0)
    expect(expected.ok).toBe(true)
    const expectedHits: SearchHit[] = expected.ok ? expected.hits : []
    expect(expectedHits.length).toBeGreaterThan(1)

    const hits = await adapter.search(QUERY, { signal: new AbortController().signal, maxResults: 8 })

    // The program never closed by itself: it was printing nothing more and waiting, so it was ended on the decision.
    expect(hits).toEqual(expectedHits)
    expect(pidWritten(pidFile)).toBe(true)
    grandchild = Number(readFileSync(pidFile, 'utf8'))
    expect(await until(() => !isAlive(grandchild as number), 3_000)).toBe(true)
    expect(existsSync(workDir())).toBe(false)
  }, 30_000)
})
