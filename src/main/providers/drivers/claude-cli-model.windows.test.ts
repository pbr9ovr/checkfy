import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AdapterError } from '../../check/adapters'
import { createClaudeCliModelAdapter } from './claude-cli-model'

// The one test that starts real processes. A fake spawn cannot show the order in which a `.cmd` shim's process tree
// is ended: `cmd.exe` must still be alive when `taskkill /T` walks the tree, or the program it started survives.
// So this runs a scratch `claude.cmd` that starts a hanging node script, through the real launch plan and the real
// spawn, and checks that the grandchild is gone after an abort.

const REQUEST = {
  claim: 'Water boils at 100 C at sea level.',
  results: [{ id: 'r1', url: 'https://example.org/boiling', title: 'Boiling point', snippet: 'Water boils at 100 C.' }]
}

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
  // A failing run must not leave a hanging process behind.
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

describe.runIf(process.platform === 'win32')('createClaudeCliModelAdapter: a real claude.cmd shim', () => {
  it('ends the program the shim started, and removes the working folder, when the check is aborted', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'checkfy-shim-test-'))
    const pidFile = join(scratch, 'pid.txt')
    const script = join(scratch, 'hang.js')
    const shim = join(scratch, 'claude.cmd')
    writeFileSync(
      script,
      `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))\nsetInterval(() => {}, 1000)\n`
    )
    writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)

    let workDir = ''
    const adapter = createClaudeCliModelAdapter(
      { id: 'checkfy-default', model: '' },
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

    const controller = new AbortController()
    const pending = adapter.assess(REQUEST, { signal: controller.signal }).then(
      () => null,
      (error: unknown) => error
    )

    // The pid file appears once node is running under cmd.exe.
    expect(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '', 15_000)).toBe(true)
    grandchild = Number(readFileSync(pidFile, 'utf8'))
    expect(isAlive(grandchild)).toBe(true)

    controller.abort()
    const error = await pending

    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).kind).toBe('aborted')
    expect(await until(() => !isAlive(grandchild as number), 3_000)).toBe(true)
    expect(existsSync(workDir)).toBe(false)
  }, 30_000)
})
