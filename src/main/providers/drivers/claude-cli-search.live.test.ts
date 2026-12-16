import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { describe, expect, it } from 'vitest'
import { buildSearchQuery } from '../../check/search-results'
import {
  childEnvironment,
  planLaunch,
  processKillerCommand,
  resolveClaudeExecutable,
  type EnvLike
} from './claude-cli-executable'
import { CLAUDE_CLI_FLAGS } from './claude-cli-model'
import type { ClaudeChild, SpawnFn } from './claude-cli-process'
import { CLAUDE_CLI_SEARCH_FLAGS, buildClaudeCliSearchPrompt, createClaudeCliSearchAdapter } from './claude-cli-search'

// Opt-in: this starts the real, signed-in `claude` program and spends a few web searches. `npm test` skips it.
//
//   CHECKFY_LIVE_CLAUDE=1 CHECKFY_RECORD_DIR=<absolute scratch folder> npx vitest run <this file>
//
// It spawns the program the way the driver does (found by resolveClaudeExecutable, launched by planLaunch, the
// child environment from childEnvironment, an empty temp folder to run in, the prompt on stdin). When
// CHECKFY_RECORD_DIR names an absolute folder, the SCRUBBED stream of each case is written there as `<case>.jsonl`;
// the builder copies those files into the fixtures folder. A raw capture is never written anywhere.
//
// It logs only elapsed times, never the content of an event.

type Json = Record<string, unknown>

const LIVE = process.platform === 'win32' && process.env.CHECKFY_LIVE_CLAUDE === '1'

const RUN_LIMIT_MS = 150_000
const CASE_LIMIT_MS = 180_000
const KILL_LIMIT_MS = 10_000

// Text that must never reach a fixture. The first spelling is a Windows path as it looks inside JSON text.
const FORBIDDEN_IN_FIXTURES = [
  'C:\\\\Users',
  'C:\\Users',
  'session_id',
  'uuid',
  'credential_expires_at',
  'usageScopes',
  'messaging_socket_path'
] as const

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Own properties only, as the reader will do.
function own(object: Json, name: string): unknown {
  return Object.hasOwn(object, name) ? object[name] : undefined
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function pick(source: Json, names: readonly string[]): Json {
  const picked: Json = {}
  for (const name of names) {
    if (Object.hasOwn(source, name)) picked[name] = source[name]
  }
  return picked
}

// --- The scrubber: an allowlist of fields per event type ------------------------------------------------------------

function scrubBlocks(content: unknown, names: readonly string[]): Json[] {
  return list(content).filter(isObject).map((block) => pick(block, names))
}

function scrubEvent(event: Json): Json {
  const type = own(event, 'type')
  const message = own(event, 'message')

  if (type === 'system' && own(event, 'subtype') === 'init') {
    return pick(event, ['type', 'subtype', 'tools', 'mcp_servers', 'claude_code_version', 'permissionMode', 'apiKeySource'])
  }
  if (type === 'assistant') {
    const kept = pick(event, ['type', 'parent_tool_use_id', 'error', 'api_error'])
    if (isObject(message)) {
      kept.message = { content: scrubBlocks(own(message, 'content'), ['type', 'id', 'name', 'input', 'text']) }
    }
    return kept
  }
  if (type === 'user') {
    const kept = pick(event, ['type', 'parent_tool_use_id'])
    if (isObject(message)) {
      kept.message = { content: scrubBlocks(own(message, 'content'), ['type', 'tool_use_id', 'is_error', 'content']) }
    }
    if (Object.hasOwn(event, 'tool_use_result')) kept.tool_use_result = event.tool_use_result
    return kept
  }
  if (type === 'rate_limit_event') {
    const info = own(event, 'rate_limit_info')
    return {
      type,
      rate_limit_info: isObject(info) ? pick(info, ['status', 'rateLimitType']) : {}
    }
  }
  if (type === 'result') {
    return pick(event, [
      'type',
      'subtype',
      'is_error',
      'api_error',
      'api_error_status',
      'result',
      'num_turns',
      'terminal_reason',
      'permission_denials'
    ])
  }
  return { type }
}

// Every `toolu_...` and `srvtoolu_...` id becomes a numbered placeholder. The same id gets the same placeholder in
// every line, so the links between events are kept.
function placeholderIds(lines: readonly string[]): string[] {
  const placeholders = new Map<string, string>()
  const counts = { toolu: 0, srvtoolu: 0 }
  return lines.map((line) =>
    line.replace(/\b(srvtoolu|toolu)_[A-Za-z0-9_-]+/g, (id: string, prefix: 'toolu' | 'srvtoolu') => {
      let placeholder = placeholders.get(id)
      if (placeholder === undefined) {
        counts[prefix] += 1
        placeholder = `${prefix}_FIXTURE_${counts[prefix]}`
        placeholders.set(id, placeholder)
      }
      return placeholder
    })
  )
}

function scrubStream(events: readonly Json[]): { lines: string[]; events: Json[] } {
  const lines = placeholderIds(events.map((event) => JSON.stringify(scrubEvent(event))))
  return { lines, events: lines.map((line) => JSON.parse(line) as Json) }
}

// --- Running the real program ---------------------------------------------------------------------------------------

interface CliRun {
  events: Json[]
  exitCode: number | null
  /** Milliseconds until a top-level tool result line arrived, or null when none did. */
  toolResultMs: number | null
  totalMs: number
}

function isToolResultLine(event: Json): boolean {
  if (own(event, 'type') !== 'user') return false
  const message = own(event, 'message')
  if (!isObject(message)) return false
  return list(own(message, 'content')).some((block) => isObject(block) && own(block, 'type') === 'tool_result')
}

// A stream of one JSON event per line, or one JSON array of events (`--output-format json --verbose`).
function parseEvents(stdout: string): Json[] {
  const whole = stdout.trim()
  try {
    const parsed: unknown = JSON.parse(whole)
    if (Array.isArray(parsed)) return parsed.filter(isObject)
    if (isObject(parsed)) return [parsed]
  } catch {
    // More than one line: read it line by line below.
  }
  const events: Json[] = []
  for (const line of whole.split(/\r?\n/)) {
    try {
      const parsed: unknown = JSON.parse(line)
      if (isObject(parsed)) events.push(parsed)
    } catch {
      // Not an event.
    }
  }
  return events
}

function withoutNames(env: EnvLike, names: readonly string[]): Record<string, string | undefined> {
  const drop = new Set(names.map((name) => name.toLowerCase()))
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.has(name.toLowerCase())))
}

function fileExists(absolutePath: string): boolean {
  try {
    return statSync(absolutePath).isFile()
  } catch {
    return false
  }
}

function killTree(pid: number | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (typeof pid !== 'number') {
      resolve()
      return
    }
    const killer = spawn(processKillerCommand(process.env), ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    const timer = setTimeout(resolve, KILL_LIMIT_MS)
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    killer.on('error', done)
    killer.on('close', done)
  })
}

async function removeFolder(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

async function runClaude(flags: readonly string[], prompt: string, env: EnvLike): Promise<CliRun> {
  const executable = resolveClaudeExecutable(env, fileExists)
  if (executable === null) throw new Error('claude was not found: install it and sign in before the live run')
  const plan = planLaunch(executable, flags, env)
  if (plan === null) throw new Error('the launch plan refused the program path')

  const workDir = await mkdtemp(join(tmpdir(), 'checkfy-live-'))
  try {
    return await new Promise<CliRun>((resolve, reject) => {
      const started = Date.now()
      const decoder = new StringDecoder('utf8')
      let stdout = ''
      let pending = ''
      let toolResultMs: number | null = null
      let finished = false

      const child = spawn(plan.command, plan.args, {
        cwd: workDir,
        env: childEnvironment(env),
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        windowsVerbatimArguments: plan.windowsVerbatimArguments,
        shell: false
      })

      const stop = setTimeout(() => {
        if (finished) return
        finished = true
        void killTree(child.pid).then(() => reject(new Error('the live run took too long and was ended')))
      }, RUN_LIMIT_MS)

      const noteLine = (line: string): void => {
        if (toolResultMs !== null || line.trim() === '') return
        try {
          const parsed: unknown = JSON.parse(line)
          if (isObject(parsed) && isToolResultLine(parsed)) toolResultMs = Date.now() - started
        } catch {
          // Not a JSON line.
        }
      }

      child.on('error', (error) => {
        if (finished) return
        finished = true
        clearTimeout(stop)
        reject(error)
      })
      child.stdout.on('data', (chunk: Buffer) => {
        const text = decoder.write(chunk)
        stdout += text
        pending += text
        const parts = pending.split('\n')
        pending = parts.pop() ?? ''
        for (const part of parts) noteLine(part)
      })
      child.on('close', (code) => {
        if (finished) return
        finished = true
        clearTimeout(stop)
        const rest = decoder.end()
        stdout += rest
        noteLine(pending + rest)
        resolve({ events: parseEvents(stdout), exitCode: code, toolResultMs, totalMs: Date.now() - started })
      })

      // A program that exits before it reads makes the pipe emit EPIPE.
      child.stdin.on('error', () => undefined)
      child.stdin.end(prompt)
    })
  } finally {
    await removeFolder(workDir)
  }
}

// --- One recorded case ----------------------------------------------------------------------------------------------

interface Captured {
  run: CliRun
  /** The scrubbed events, as they were written to the recording. */
  events: Json[]
}

async function capture(name: string, flags: readonly string[], prompt: string, env: EnvLike = process.env): Promise<Captured> {
  const run = await runClaude(flags, prompt, env)
  const scrubbed = scrubStream(run.events)

  // Elapsed times only. Nothing the program printed is logged.
  console.log(
    `[live ${name}] tool result after ${run.toolResultMs === null ? 'n/a' : `${run.toolResultMs} ms`}, total ${run.totalMs} ms`
  )

  const text = scrubbed.lines.join('\n')
  for (const marker of FORBIDDEN_IN_FIXTURES) expect(text, `the scrubbed ${name} stream holds ${marker}`).not.toContain(marker)

  const recordDir = process.env.CHECKFY_RECORD_DIR
  if (recordDir !== undefined && isAbsolute(recordDir)) {
    await mkdir(recordDir, { recursive: true })
    await writeFile(join(recordDir, `${name}.jsonl`), scrubbed.lines.join('\n') + '\n')
  }
  return { run, events: scrubbed.events }
}

// A throwaway sign-in state: no stored login, and the API credentials left out of the environment.
async function signedOutEnvironment(configDir: string): Promise<EnvLike> {
  return { ...withoutNames(process.env, ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']), CLAUDE_CONFIG_DIR: configDir }
}

async function withEmptyConfigFolder<T>(use: (configDir: string) => Promise<T>): Promise<T> {
  const configDir = await mkdtemp(join(tmpdir(), 'checkfy-live-config-'))
  try {
    return await use(configDir)
  } finally {
    await removeFolder(configDir)
  }
}

function topLevel(events: readonly Json[]): Json[] {
  return events.filter((event) => {
    const parent = own(event, 'parent_tool_use_id')
    return parent === null || parent === undefined
  })
}

function contentBlocks(event: Json): Json[] {
  const message = own(event, 'message')
  return isObject(message) ? list(own(message, 'content')).filter(isObject) : []
}

function initOf(events: readonly Json[]): Json | undefined {
  return events.find((event) => own(event, 'type') === 'system' && own(event, 'subtype') === 'init')
}

const INERT_PIPE = { on: () => undefined, end: () => undefined }

/**
 * The real spawn, wrapped the way the driver wraps it, that also hands everything the program prints to `onOutput`.
 * The adapter runs on it unchanged, so the test can compare its hits with the links of the very run it read.
 */
function teeingSpawn(onOutput: (text: string) => void): SpawnFn {
  return (command, args, options) => {
    const child = spawn(command, [...args], options)
    const decoder = new StringDecoder('utf8')
    child.stdout?.on('data', (chunk: Buffer) => onOutput(decoder.write(chunk)))
    return {
      get pid() {
        return child.pid
      },
      stdin: child.stdin ?? INERT_PIPE,
      stdout: child.stdout ?? INERT_PIPE,
      on: child.on.bind(child) as ClaudeChild['on'],
      kill: () => child.kill()
    }
  }
}

/** Every link the tool results of a printed stream carry in their structured part. Only complete lines are read. */
function toolResultUrls(printed: string): Set<string> {
  const urls = new Set<string>()
  for (const line of printed.split('\n').slice(0, -1)) {
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!isObject(event)) continue
    const structured = own(event, 'tool_use_result')
    if (!isObject(structured)) continue
    for (const entry of list(own(structured, 'results')).filter(isObject)) {
      for (const item of list(own(entry, 'content')).filter(isObject)) {
        const url = own(item, 'url')
        if (typeof url === 'string') urls.add(url)
      }
    }
  }
  return urls
}

describe.runIf(LIVE)('claude CLI search: the real program (opt-in)', () => {
  it(
    'good: one WebSearch call, and a structured tool result of titles and links',
    async () => {
      const { run, events } = await capture(
        'good',
        CLAUDE_CLI_SEARCH_FLAGS,
        buildClaudeCliSearchPrompt('The Eiffel Tower is about 330 metres tall.')
      )

      expect(run.exitCode).toBe(0)
      expect(own(events[0], 'type')).toBe('system')
      expect(own(events[0], 'subtype')).toBe('init')
      expect(own(events[0], 'tools')).toEqual(['WebSearch'])

      const top = topLevel(events)
      const resultIndex = top.findIndex(isToolResultLine)
      expect(resultIndex).toBeGreaterThan(0)

      // Exactly one top-level tool call arrives before the tool result, and it is the search.
      const calls = top
        .slice(0, resultIndex)
        .filter((event) => own(event, 'type') === 'assistant')
        .flatMap(contentBlocks)
        .filter((block) => own(block, 'type') === 'tool_use')
      expect(calls).toHaveLength(1)
      expect(own(calls[0], 'name')).toBe('WebSearch')

      const answer = top[resultIndex]
      const linked = contentBlocks(answer).find((block) => own(block, 'type') === 'tool_result')
      expect(own(linked as Json, 'tool_use_id')).toBe(own(calls[0], 'id'))

      // The structured result: an object entry whose content is a non-empty list of {title, url}.
      const structured = own(answer, 'tool_use_result')
      expect(isObject(structured)).toBe(true)
      const entries = list(own(structured as Json, 'results')).filter(isObject)
      const withLinks = entries.filter((entry) => list(own(entry, 'content')).length > 0)
      expect(withLinks.length).toBeGreaterThan(0)
      for (const entry of withLinks) {
        for (const item of list(own(entry, 'content'))) {
          expect(isObject(item)).toBe(true)
          expect(typeof own(item as Json, 'title')).toBe('string')
          const url = own(item as Json, 'url')
          expect(typeof url).toBe('string')
          expect(['http:', 'https:']).toContain(new URL(url as string).protocol)
        }
      }
    },
    CASE_LIMIT_MS
  )

  it(
    'adapter: the real adapter returns at least two hits, each one a link of the tool result of the same run',
    async () => {
      let printed = ''
      const adapter = createClaudeCliSearchAdapter(
        { id: 'live', model: '' },
        {
          env: process.env,
          spawn: teeingSpawn((text) => {
            printed += text
          })
        }
      )
      const started = Date.now()

      const hits = await adapter.search(buildSearchQuery('The Eiffel Tower is about 330 metres tall.'), {
        signal: new AbortController().signal,
        maxResults: 8
      })

      // Elapsed time only. Nothing the program printed is logged.
      console.log(`[live adapter] ${hits.length} hits after ${Date.now() - started} ms`)
      const fromTool = toolResultUrls(printed)
      expect(fromTool.size).toBeGreaterThan(0)
      expect(hits.length).toBeGreaterThanOrEqual(2)
      for (const hit of hits) expect(fromTool.has(hit.url)).toBe(true)
    },
    CASE_LIMIT_MS
  )

  it(
    'few-or-no-results: records whatever comes back for a query that matches nothing',
    async () => {
      const { events } = await capture(
        'few-or-no-results',
        CLAUDE_CLI_SEARCH_FLAGS,
        buildClaudeCliSearchPrompt('qzxv 9481 plmw vbnk trq')
      )
      expect(own(events[0], 'subtype')).toBe('init')
      expect(own(events[0], 'tools')).toEqual(['WebSearch'])
      expect(events.some((event) => own(event, 'type') === 'result')).toBe(true)
    },
    CASE_LIMIT_MS
  )

  it(
    'not-signed-in: no stored login gives api_error no_credential',
    async () => {
      await withEmptyConfigFolder(async (configDir) => {
        const { events } = await capture(
          'not-signed-in',
          CLAUDE_CLI_SEARCH_FLAGS,
          buildClaudeCliSearchPrompt('The Eiffel Tower is about 330 metres tall.'),
          await signedOutEnvironment(configDir)
        )
        const result = events.find((event) => own(event, 'type') === 'result')
        expect(result).toBeDefined()
        expect(own(result as Json, 'is_error')).toBe(true)
        expect(own(result as Json, 'api_error')).toBe('no_credential')
      })
    },
    CASE_LIMIT_MS
  )

  it(
    'model-tools-off: the model call flags give an empty tool list',
    async () => {
      await withEmptyConfigFolder(async (configDir) => {
        // `--output-format json` alone prints only the final envelope. With `--verbose` it prints the whole event
        // list, whose first entry is the init event that names the tools.
        const { events } = await capture(
          'model-tools-off',
          [...CLAUDE_CLI_FLAGS, '--verbose'],
          'Reply with the word ok.',
          await signedOutEnvironment(configDir)
        )
        const init = initOf(events)
        expect(init).toBeDefined()
        expect(own(init as Json, 'tools')).toEqual([])
      })
    },
    CASE_LIMIT_MS
  )
})
