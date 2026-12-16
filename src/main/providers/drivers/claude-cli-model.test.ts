import { EventEmitter } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findCheckResultProblems, type CheckResult } from '../../../shared/check'
import { COPY } from '../../../shared/copy'
import { AdapterError, type AdapterErrorKind, type AssessmentRequest, type SearchHit } from '../../check/adapters'
import { createFakeSearchAdapter } from '../../check/fake-adapters'
import { runCheckPipeline, type PipelineOutcome } from '../../check/pipeline'
import { ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserMessage } from '../../check/prompt'
import { normalizeSearchResults } from '../../check/search-results'
import { confirmClaimText } from '../../claim/confirmed-claim'
import type { ModelProviderConfig } from '../config'
import {
  CLAUDE_CLI_FLAGS,
  createClaudeCliModelAdapter,
  type ClaudeChild,
  type ClaudeCliDeps,
  type SpawnFn
} from './claude-cli-model'
import { CLI_OUTPUT_MAX_BYTES } from './claude-cli-output'
import type { EnvLike } from './claude-cli-executable'

type Config = Pick<ModelProviderConfig, 'id' | 'model'>

const CONFIG: Config = { id: 'checkfy-default', model: '' }

const REQUEST: AssessmentRequest = {
  claim: 'Water boils at 100 C at sea level.',
  results: [
    { id: 'r1', url: 'https://example.org/boiling', title: 'Boiling point', snippet: 'Water boils at 100 C exactly.' },
    { id: 'r2', url: 'https://example.net/steam', title: 'Steam', snippet: 'Steam is water vapour.' }
  ]
}

const ANSWER = '{"supporting":["r1"],"contradicting":[],"explanation":"r1 agrees.","reasoning":"[r1] agrees."}'

const NPM_CMD = 'C:\\Users\\tester\\AppData\\Roaming\\npm\\claude.cmd'
const LOCAL_EXE = 'C:\\Users\\tester\\.local\\bin\\claude.exe'
const COMSPEC = 'C:\\Windows\\System32\\cmd.exe'
const SENTINEL = 'SENTINEL-SEARCH-KEY-123456'

// Plain objects only: the real environment is never read.
const TERMINAL_ENV: EnvLike = {
  Path: 'C:\\Windows\\System32',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\tester',
  ComSpec: COMSPEC
}
const START_MENU_ENV: EnvLike = {
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\tester',
  ComSpec: COMSPEC
}

function disk(...files: string[]): (absolutePath: string) => boolean {
  const known = new Set(files)
  return (absolutePath) => known.has(absolutePath)
}

function envelope(result: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result,
    total_cost_usd: 0.01,
    ...extra
  })
}

// The verified reply of a CLI with no stored login (see the claude-cli-driver-traps note).
const NOT_LOGGED_IN = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error: 'no_credential',
  result: 'Not logged in · Please run /login',
  total_cost_usd: 0
})

/** A stand-in for a child process: it records what is written and lets a test emit `data`, `close` and `error`. */
class FakeChild extends EventEmitter {
  readonly pid: number | undefined
  readonly stdinEvents = new EventEmitter()
  readonly stdoutEvents = new EventEmitter()
  readonly order: string[] = []
  readonly writes: string[] = []
  killCalls = 0
  stdinEnded = false

  readonly stdin = {
    on: (event: 'error', listener: (error: Error) => void): unknown => {
      this.order.push(`stdin.on:${event}`)
      return this.stdinEvents.on(event, listener)
    },
    end: (data: string): void => {
      this.order.push('stdin.end')
      this.writes.push(data)
      this.stdinEnded = true
    }
  }

  readonly stdout = {
    on: (event: 'data', listener: (chunk: Buffer | string) => void): unknown => this.stdoutEvents.on(event, listener)
  }

  constructor(pid?: number) {
    super()
    this.pid = pid
  }

  kill(): boolean {
    this.killCalls++
    return true
  }

  data(chunk: Buffer | string): void {
    this.stdoutEvents.emit('data', chunk)
  }

  closeWith(code: number | null): void {
    this.emit('close', code)
  }
}

interface SpawnCall {
  command: string
  args: readonly string[]
  options: Parameters<SpawnFn>[2]
  child: FakeChild
  /** What the working folder held when the program was started, or null when it did not exist. */
  cwdListing: string[] | null
}

type Script = (call: SpawnCall) => void

interface FakeSpawn {
  spawn: SpawnFn
  calls: SpawnCall[]
  claudeCalls: () => SpawnCall[]
  killerCalls: () => SpawnCall[]
}

const KILLER_COMMAND = 'C:\\Windows\\System32\\taskkill.exe'

function isKiller(command: string): boolean {
  return /taskkill\.exe$/i.test(command)
}

/** The process killer ends at once and well: `taskkill` exits with 0 a microtask after it is started. */
const killerEndsAtOnce: Script = ({ child }) => child.closeWith(0)

/**
 * `script` runs a microtask after the program is started, once the adapter has attached its listeners.
 * `killerScript` does the same for the process killer, which a test can leave hanging or make fail.
 */
function fakeSpawn(script: Script = () => undefined, pid?: number, killerScript: Script = killerEndsAtOnce): FakeSpawn {
  const calls: SpawnCall[] = []
  const spawn: SpawnFn = (command, args, options) => {
    const killer = isKiller(command)
    const child = new FakeChild(killer ? undefined : pid)
    let cwdListing: string[] | null = null
    if (typeof options.cwd === 'string' && existsSync(options.cwd)) cwdListing = readdirSync(options.cwd)
    const call: SpawnCall = { command, args, options, child, cwdListing }
    calls.push(call)
    void Promise.resolve().then(() => (killer ? killerScript(call) : script(call)))
    return child as ClaudeChild
  }
  return {
    spawn,
    calls,
    claudeCalls: () => calls.filter((call) => !isKiller(call.command)),
    killerCalls: () => calls.filter((call) => isKiller(call.command))
  }
}

function replying(stdout: string, code: number | null = 0): Script {
  return ({ child }) => {
    child.data(stdout)
    child.closeWith(code)
  }
}

const hanging: Script = () => undefined

function adapterWith(deps: ClaudeCliDeps, config: Config = CONFIG): ReturnType<typeof createClaudeCliModelAdapter> {
  return createClaudeCliModelAdapter(config, deps)
}

/** The usual wiring: a terminal environment and a `claude.cmd` in the npm global folder. */
function installed(fake: FakeSpawn, extra: ClaudeCliDeps = {}): ClaudeCliDeps {
  return { env: TERMINAL_ENV, fileExists: disk(NPM_CMD), spawn: fake.spawn, ...extra }
}

function liveSignal(): AbortSignal {
  return new AbortController().signal
}

async function failureOf(promise: Promise<unknown>): Promise<AdapterError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AdapterError) return error
    throw error
  }
  throw new Error('expected the promise to reject')
}

/** An error message is fixed text: nothing the user wrote, nothing the CLI printed, no path, no key. */
function expectNoLeak(error: AdapterError, ...extra: string[]): void {
  const secrets = [
    REQUEST.claim,
    ...REQUEST.results.map((result) => result.snippet),
    ...REQUEST.results.map((result) => result.url),
    NPM_CMD,
    LOCAL_EXE,
    'AppData',
    SENTINEL,
    ...extra
  ]
  for (const secret of secrets) expect(error.message).not.toContain(secret)
}

let consoleSpies: Array<ReturnType<typeof vi.spyOn>> = []

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined)
  )
})

afterEach(() => {
  // The driver never logs, in any scenario of this file.
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('createClaudeCliModelAdapter: a successful check', () => {
  it('resolves with the exact reply text and starts one program with the fixed flags and the prompt on stdin', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))
    const adapter = adapterWith(installed(fake))

    const text = await adapter.assess(REQUEST, { signal: liveSignal() })

    expect(text).toBe(ANSWER)
    expect(adapter.providerId).toBe('checkfy-default')
    expect(fake.claudeCalls()).toHaveLength(1)
    const [call] = fake.claudeCalls()

    // `.cmd` is the only thing installed here, so the command line is the interpreter's: read the flags from it.
    expect(call.command).toBe(COMSPEC)
    expect(call.args[3]).toContain('-p --output-format json --tools "" --no-session-persistence')
    expect(call.options.shell).not.toBe(true)
    expect(call.options.stdio).toEqual(['pipe', 'pipe', 'ignore'])
    expect(call.options.windowsHide).toBe(true)

    expect(call.child.writes).toEqual([ASSESSMENT_SYSTEM_PROMPT + '\n\n' + buildAssessmentUserMessage(REQUEST)])
    expect(call.child.stdinEnded).toBe(true)
  })

  it('passes exactly the fixed flags to a claude.exe, with no tools, no bare mode, no MCP config and no allow list', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith({ env: TERMINAL_ENV, fileExists: disk(LOCAL_EXE), spawn: fake.spawn }).assess(REQUEST, {
      signal: liveSignal()
    })

    const [call] = fake.claudeCalls()
    expect(call.command).toBe(LOCAL_EXE)
    expect(call.args).toEqual([...CLAUDE_CLI_FLAGS])
    const toolsAt = call.args.indexOf('--tools')
    expect(toolsAt).toBeGreaterThanOrEqual(0)
    expect(call.args[toolsAt + 1]).toBe('')
    for (const flag of ['--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config', '-p']) {
      expect(call.args).toContain(flag)
    }
    for (const forbidden of ['--bare', '--mcp-config', '--allowedTools', '--allowed-tools', '--model', '--system-prompt']) {
      expect(call.args).not.toContain(forbidden)
    }
    expect(call.options.shell).toBe(false)
  })

  it('never puts the claim, a snippet or a URL in the command or the arguments', async () => {
    for (const files of [[LOCAL_EXE], [NPM_CMD]]) {
      const fake = fakeSpawn(replying(envelope(ANSWER)))
      await adapterWith({ env: TERMINAL_ENV, fileExists: disk(...files), spawn: fake.spawn }).assess(REQUEST, {
        signal: liveSignal()
      })

      const [call] = fake.claudeCalls()
      const commandLine = JSON.stringify([call.command, call.args])
      expect(commandLine).not.toContain(REQUEST.claim)
      expect(commandLine).not.toContain('Water boils')
      for (const result of REQUEST.results) {
        expect(commandLine).not.toContain(result.snippet)
        expect(commandLine).not.toContain(result.url)
        expect(commandLine).not.toContain(result.title)
      }
    }
  })

  it('appends --model only when the config names a model', async () => {
    const without = fakeSpawn(replying(envelope(ANSWER)))
    await adapterWith({ env: TERMINAL_ENV, fileExists: disk(LOCAL_EXE), spawn: without.spawn }).assess(REQUEST, {
      signal: liveSignal()
    })
    expect(without.claudeCalls()[0].args).not.toContain('--model')

    const named = fakeSpawn(replying(envelope(ANSWER)))
    await adapterWith(
      { env: TERMINAL_ENV, fileExists: disk(LOCAL_EXE), spawn: named.spawn },
      { id: 'checkfy-default', model: 'claude-opus-5-5' }
    ).assess(REQUEST, { signal: liveSignal() })
    const { args } = named.claudeCalls()[0]
    expect(args.slice(-2)).toEqual(['--model', 'claude-opus-5-5'])
    expect(args.slice(0, -2)).toEqual([...CLAUDE_CLI_FLAGS])

    // Through a `.cmd` the name is part of the one command line.
    const viaCmd = fakeSpawn(replying(envelope(ANSWER)))
    await adapterWith(installed(viaCmd), { id: 'checkfy-default', model: 'opus[1m]' }).assess(REQUEST, {
      signal: liveSignal()
    })
    expect(viaCmd.claudeCalls()[0].args[3]).toMatch(/ --model opus\[1m\]"$/)
  })

  it('decodes the output once at the end, so a character split across two chunks survives', async () => {
    const reply = Buffer.from(envelope('Café is open.'), 'utf8')
    const cut = reply.indexOf(0xc3) + 1 // between the two bytes of "é"
    const fake = fakeSpawn(({ child }) => {
      child.data(reply.subarray(0, cut))
      child.data(reply.subarray(cut))
      child.closeWith(0)
    })

    const text = await adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() })

    expect(text).toBe('Café is open.')
  })

  it('waits for close, not for the end of the output, and ignores a reply that has no close yet', async () => {
    let release: () => void = () => undefined
    const fake = fakeSpawn(({ child }) => {
      child.data(envelope(ANSWER))
      release = () => child.closeWith(0)
    })
    const settled = vi.fn()

    const pending = adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() })
    void pending.then(settled, settled)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()

    release()
    await expect(pending).resolves.toBe(ANSWER)
  })

  it('clears its timer and its abort listener when it succeeds', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const added = vi.spyOn(controller.signal, 'addEventListener')
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    const fake = fakeSpawn(replying(envelope(ANSWER)))
    const adapter = adapterWith(installed(fake, { makeWorkDir: async () => 'C:\\work\\a', removeWorkDir: async () => undefined }))

    const pending = adapter.assess(REQUEST, { signal: controller.signal })
    await vi.advanceTimersByTimeAsync(0)
    await expect(pending).resolves.toBe(ANSWER)

    expect(vi.getTimerCount()).toBe(0)
    const abortListeners = added.mock.calls.filter(([type]) => type === 'abort')
    expect(abortListeners).toHaveLength(1)
    expect(removed.mock.calls.some(([type, listener]) => type === 'abort' && listener === abortListeners[0][1])).toBe(true)
  })
})

describe('createClaudeCliModelAdapter: finding and starting the program', () => {
  it('starts a claude.exe directly, without the command interpreter', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith({ env: TERMINAL_ENV, fileExists: disk(LOCAL_EXE), spawn: fake.spawn }).assess(REQUEST, {
      signal: liveSignal()
    })

    const [call] = fake.claudeCalls()
    expect(call.command).toBe(LOCAL_EXE)
    expect(call.options.windowsVerbatimArguments).toBe(false)
  })

  it('starts a claude.cmd through cmd.exe from ComSpec with the verbatim switches and one quoted command line', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() })

    const [call] = fake.claudeCalls()
    expect(call.command).toBe(COMSPEC)
    expect(call.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(call.args).toHaveLength(4)
    expect(call.args[3].startsWith(`""${NPM_CMD}" `)).toBe(true)
    expect(call.options.windowsVerbatimArguments).toBe(true)
    expect(call.options.shell).toBe(false)
  })

  it('finds a claude.cmd in %APPDATA%\\npm when the environment has no PATH at all (a Start Menu launch)', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith({ env: START_MENU_ENV, fileExists: disk(NPM_CMD), spawn: fake.spawn }).assess(REQUEST, {
      signal: liveSignal()
    })

    expect(fake.claudeCalls()).toHaveLength(1)
    expect(fake.claudeCalls()[0].args[3]).toContain(NPM_CMD)
  })

  it('finds a claude.exe in %USERPROFILE%\\.local\\bin when the environment has no PATH at all', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith({ env: START_MENU_ENV, fileExists: disk(LOCAL_EXE), spawn: fake.spawn }).assess(REQUEST, {
      signal: liveSignal()
    })

    expect(fake.claudeCalls()[0].command).toBe(LOCAL_EXE)
  })

  it('lets CHECKFY_CLAUDE_PATH win when it names an existing .exe', async () => {
    const override = 'D:\\tools\\claude.exe'
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    await adapterWith({
      env: { ...TERMINAL_ENV, CHECKFY_CLAUDE_PATH: override },
      fileExists: disk(override, NPM_CMD),
      spawn: fake.spawn
    }).assess(REQUEST, { signal: liveSignal() })

    expect(fake.claudeCalls()[0].command).toBe(override)
  })

  it('gives the child an environment with no CHECKFY_ name, and the search key is nowhere in the spawn call', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))
    const env: EnvLike = {
      ...TERMINAL_ENV,
      CHECKFY_SEARCH_API_KEY: SENTINEL,
      checkfy_default_model_api_key: SENTINEL,
      CHECKFY_CLAUDE_PATH: 'D:\\tools\\claude.exe',
      ANTHROPIC_BASE_URL: 'https://gateway.example.org'
    }

    await adapterWith({ env, fileExists: disk(NPM_CMD), spawn: fake.spawn }).assess(REQUEST, { signal: liveSignal() })

    const [call] = fake.claudeCalls()
    const childEnv = call.options.env ?? {}
    expect(Object.keys(childEnv).filter((name) => name.toUpperCase().startsWith('CHECKFY_'))).toEqual([])
    expect(JSON.stringify([call.command, call.args, call.options])).not.toContain(SENTINEL)
    // The rest of the environment is passed through, including the user's own Claude settings.
    expect(childEnv.Path).toBe('C:\\Windows\\System32')
    expect(childEnv.USERPROFILE).toBe('C:\\Users\\tester')
    expect(childEnv.ANTHROPIC_BASE_URL).toBe('https://gateway.example.org')
  })
})

describe('createClaudeCliModelAdapter: the working folder', () => {
  it('runs in a new, empty folder under the temp folder, and removes it after a success and after a failure', async () => {
    const seen: string[] = []

    for (const stdout of [envelope(ANSWER), NOT_LOGGED_IN]) {
      const fake = fakeSpawn(replying(stdout, stdout === NOT_LOGGED_IN ? 1 : 0))
      const adapter = adapterWith(installed(fake))

      await adapter.assess(REQUEST, { signal: liveSignal() }).catch(() => undefined)

      const [call] = fake.claudeCalls()
      const cwd = String(call.options.cwd)
      expect(call.cwdListing).toEqual([])
      expect(relative(tmpdir(), cwd).startsWith('..')).toBe(false)
      expect(cwd).not.toBe(tmpdir())
      expect(existsSync(cwd)).toBe(false)
      seen.push(cwd)
    }

    expect(new Set(seen).size).toBe(2)
  })

  it('uses a different folder for every call, even on the same adapter', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))
    const adapter = adapterWith(installed(fake))

    await adapter.assess(REQUEST, { signal: liveSignal() })
    await adapter.assess(REQUEST, { signal: liveSignal() })

    const [first, second] = fake.claudeCalls().map((call) => call.options.cwd)
    expect(first).not.toBe(second)
  })

  it('removes the folder it made when the program cannot be started', async () => {
    const removed: string[] = []
    const spawn: SpawnFn = () => {
      throw Object.assign(new Error(`spawn EINVAL ${NPM_CMD}`), { code: 'EINVAL' })
    }

    const error = await failureOf(
      adapterWith({
        env: TERMINAL_ENV,
        fileExists: disk(NPM_CMD),
        spawn,
        makeWorkDir: async () => 'C:\\work\\x',
        removeWorkDir: async (dir) => void removed.push(dir)
      }).assess(REQUEST, { signal: liveSignal() })
    )

    expect(error.kind).toBe('unavailable')
    expect(removed).toEqual(['C:\\work\\x'])
  })

  it('swallows an error from removing the folder', async () => {
    const fake = fakeSpawn(replying(envelope(ANSWER)))

    const text = await adapterWith(
      installed(fake, {
        makeWorkDir: async () => 'C:\\work\\x',
        removeWorkDir: () => Promise.reject(new Error(`EBUSY ${REQUEST.claim}`))
      })
    ).assess(REQUEST, { signal: liveSignal() })

    expect(text).toBe(ANSWER)
  })

  it('reports bad-response, with fixed text, when the folder cannot be made, and starts nothing', async () => {
    const fake = fakeSpawn()

    const error = await failureOf(
      adapterWith(
        installed(fake, { makeWorkDir: () => Promise.reject(new Error(`EACCES C:\\Users\\tester\\Temp ${REQUEST.claim}`)) })
      ).assess(REQUEST, { signal: liveSignal() })
    )

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Could not prepare a working folder')
    expect(fake.calls).toHaveLength(0)
  })
})

describe('createClaudeCliModelAdapter: the program is missing or cannot start', () => {
  it('rejects unavailable, and starts nothing and makes no folder, when no claude is found', async () => {
    const fake = fakeSpawn()
    const makeWorkDir = vi.fn(async () => 'C:\\work\\x')

    const error = await failureOf(
      adapterWith({ env: TERMINAL_ENV, fileExists: disk(), spawn: fake.spawn, makeWorkDir }).assess(REQUEST, {
        signal: liveSignal()
      })
    )

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI was not found')
    expect(fake.calls).toHaveLength(0)
    expect(makeWorkDir).not.toHaveBeenCalled()
    expectNoLeak(error)
  })

  it('with the default empty environment nothing is found', async () => {
    const fake = fakeSpawn()

    const error = await failureOf(
      adapterWith({ spawn: fake.spawn, fileExists: () => true }).assess(REQUEST, { signal: liveSignal() })
    )

    expect(error.kind).toBe('unavailable')
    expect(fake.calls).toHaveLength(0)
  })

  it('rejects unavailable when the found path cannot be started safely, and starts nothing', async () => {
    const fake = fakeSpawn()
    const unsafe = 'C:\\Users\\a&b\\claude.cmd'

    const error = await failureOf(
      adapterWith({
        env: { ...TERMINAL_ENV, CHECKFY_CLAUDE_PATH: unsafe },
        fileExists: disk(unsafe),
        spawn: fake.spawn
      }).assess(REQUEST, { signal: liveSignal() })
    )

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI could not be started')
    expect(fake.calls).toHaveLength(0)
    expectNoLeak(error, unsafe)
  })

  it('maps a spawn that throws (EINVAL) to unavailable without echoing the error', async () => {
    const spawn: SpawnFn = () => {
      throw Object.assign(new Error(`spawn EINVAL ${NPM_CMD} ${REQUEST.claim}`), { code: 'EINVAL' })
    }

    const error = await failureOf(adapterWith({ env: TERMINAL_ENV, fileExists: disk(NPM_CMD), spawn }).assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI could not be started')
    expectNoLeak(error)
  })

  it("maps the child's error event (ENOENT) to unavailable without echoing the error", async () => {
    const fake = fakeSpawn(({ child }) => {
      child.emit('error', Object.assign(new Error(`spawn ${LOCAL_EXE} ENOENT`), { code: 'ENOENT' }))
    })

    const error = await failureOf(
      adapterWith({ env: TERMINAL_ENV, fileExists: disk(LOCAL_EXE), spawn: fake.spawn }).assess(REQUEST, {
        signal: liveSignal()
      })
    )

    expect(error.kind).toBe('unavailable')
    expectNoLeak(error)
  })

  it('through the pipeline, a missing program ends as not-configured with the sign-in copy', async () => {
    const fake = fakeSpawn()
    const outcome = await runWith(adapterWith({ env: TERMINAL_ENV, fileExists: disk(), spawn: fake.spawn }))

    expect(outcome.status).toBe('not-configured')
    expect(outcome.explanation).toBe(COPY.check.status.claudeCliSetup)
    expect(outcome.rating).toBeNull()
    expect(fake.calls).toHaveLength(0)
  })
})

describe('createClaudeCliModelAdapter: not signed in', () => {
  it('maps the verified not-logged-in reply (exit 1) to unavailable with fixed text', async () => {
    const fake = fakeSpawn(replying(NOT_LOGGED_IN, 1))

    const error = await failureOf(adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI is not signed in or not ready')
    expectNoLeak(error, 'Not logged in', 'no_credential', '/login')
  })

  it('through the pipeline, it ends as not-configured with the same copy', async () => {
    const fake = fakeSpawn(replying(NOT_LOGGED_IN, 1))

    const outcome = await runWith(adapterWith(installed(fake)))

    expect(outcome.status).toBe('not-configured')
    expect(outcome.explanation).toBe(COPY.check.status.claudeCliSetup)
  })

  it('has a stdin error listener before it writes, so a child that exits unread (EPIPE) is not an uncaught exception', async () => {
    let emitting: (() => void) | null = null
    const fake = fakeSpawn(({ child }) => {
      // An EventEmitter with no listener throws on 'error': this is the uncaught exception of the main process.
      emitting = () =>
        child.stdinEvents.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
      expect(emitting).not.toThrow()
      child.data(NOT_LOGGED_IN)
      child.closeWith(1)
    })

    const error = await failureOf(adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() }))

    expect(emitting).not.toBeNull()
    expect(error.kind).toBe('unavailable')
    const [call] = fake.claudeCalls()
    expect(call.child.order).toEqual(['stdin.on:error', 'stdin.end'])
  })

  it('still settles normally when the stdin error arrives after the child already closed', async () => {
    const fake = fakeSpawn(({ child }) => {
      child.data(NOT_LOGGED_IN)
      child.closeWith(1)
      expect(() => child.stdinEvents.emit('error', new Error('write EPIPE'))).not.toThrow()
    })

    const error = await failureOf(adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('unavailable')
  })
})

describe('createClaudeCliModelAdapter: a bad answer', () => {
  it('maps output that is not an envelope to bad-response on exit 0, and to unavailable on a failed exit', async () => {
    const garbage = `Segmentation fault ${REQUEST.claim}`

    const clean = fakeSpawn(replying(garbage, 0))
    const bad = await failureOf(adapterWith(installed(clean)).assess(REQUEST, { signal: liveSignal() }))
    expect(bad.kind).toBe('bad-response')
    expect(bad.message).toBe('Claude CLI answer was not usable')
    expectNoLeak(bad, 'Segmentation')

    const failed = fakeSpawn(replying(garbage, 3))
    const unavailable = await failureOf(adapterWith(installed(failed)).assess(REQUEST, { signal: liveSignal() }))
    expect(unavailable.kind).toBe('unavailable')
    expectNoLeak(unavailable, 'Segmentation')
  })

  it('maps a rate limit reply to rate-limited with fixed text', async () => {
    const limited = envelope(`Rate limited for ${REQUEST.claim}`, { is_error: true, api_error_status: 429 })
    const fake = fakeSpawn(replying(limited, 1))

    const error = await failureOf(adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('rate-limited')
    expect(error.message).toBe('Claude CLI rate limit reached')
    expectNoLeak(error, 'Rate limited')
  })

  it('returns the text of a valid envelope unparsed, and the pipeline ends model-failed when it is not an assessment', async () => {
    const refusal = 'I cannot help with that'
    const fake = fakeSpawn(replying(envelope(refusal)))
    const adapter = adapterWith(installed(fake))

    await expect(adapter.assess(REQUEST, { signal: liveSignal() })).resolves.toBe(refusal)

    const outcome = await runWith(adapter)
    expect(outcome.status).toBe('model-failed')
    expect(outcome.explanation).toBe(COPY.check.status.modelFailed)
    expect(outcome.supporting).toEqual([])
    expect(outcome.contradicting).toEqual([])
    expect(outcome.rating).toBeNull()
  })
})

const CLAIM_TEXT = 'The Eiffel Tower is 330 metres tall.'

function mintClaim() {
  const result = confirmClaimText(CLAIM_TEXT, 'screenshot')
  if (!result.ok) throw new Error(`expected a minted claim, got ${result.reason}`)
  return result.claim
}

/** Three hits on three different hosts: the pipeline numbers them r1, r2, r3. */
const HITS: SearchHit[] = [
  { url: 'https://alpha.example.org/tower', title: 'Tower facts', snippet: 'The tower is 330 metres high.' },
  { url: 'https://beta.example.net/paris', title: 'Paris guide', snippet: 'Roughly 300 metres, some say.' },
  { url: 'https://gamma.example.com/iron', title: 'Iron lattice', snippet: 'Built of wrought iron.' }
]

async function runWith(
  model: ReturnType<typeof createClaudeCliModelAdapter>,
  hits: SearchHit[] = HITS
): Promise<PipelineOutcome> {
  const controller = new AbortController()
  return runCheckPipeline(mintClaim(), {
    search: createFakeSearchAdapter({ hits }),
    model,
    isOnline: () => true,
    signal: controller.signal,
    log: () => undefined
  })
}

function asResult(outcome: PipelineOutcome): CheckResult {
  return {
    checkId: 'check-1',
    claim: CLAIM_TEXT,
    source: 'screenshot',
    finishedAt: '2026-12-16T10:00:00.000Z',
    ...outcome
  }
}

function answeringWith(assessment: Record<string, unknown>): ReturnType<typeof createClaudeCliModelAdapter> {
  const fake = fakeSpawn(replying(envelope(JSON.stringify(assessment))))
  return adapterWith(installed(fake))
}

describe('createClaudeCliModelAdapter: the evidence rules through the pipeline', () => {
  it('drops a cited id that was not retrieved, builds every citation from the retrieved result, and rates 0-10', async () => {
    const retrieved = normalizeSearchResults(HITS)
    const model = answeringWith({
      supporting: ['r1', 'r9'],
      contradicting: ['r2'],
      explanation: 'One source agrees and one source disagrees.',
      reasoning: '[r1] and [r9] agree; [r2] differs.'
    })

    const outcome = await runWith(model)

    expect(outcome.status).toBe('rated')
    expect(outcome.supporting.map((citation) => citation.id)).toEqual(['r1'])
    expect(outcome.contradicting.map((citation) => citation.id)).toEqual(['r2'])
    expect(outcome.supporting[0]).toEqual(retrieved[0])
    expect(outcome.contradicting[0]).toEqual(retrieved[1])
    expect(outcome.reasoning).not.toContain('r9')
    expect(JSON.stringify(outcome)).not.toContain('r9')
    expect(Number.isInteger(outcome.rating)).toBe(true)
    expect(outcome.rating).toBeGreaterThanOrEqual(0)
    expect(outcome.rating).toBeLessThanOrEqual(10)
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
  })

  it('gives N/A when only one source is cited, with the fixed not-enough-evidence sentence', async () => {
    const outcome = await runWith(
      answeringWith({ supporting: ['r1'], contradicting: [], explanation: 'One source.', reasoning: '[r1]' })
    )

    expect(outcome.status).toBe('not-enough-evidence')
    expect(outcome.rating).toBeNull()
    expect(outcome.explanation).toBe(COPY.check.status.notEnoughEvidence)
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
  })

  it('gives N/A when every cited id is outside the retrieved set', async () => {
    const outcome = await runWith(
      answeringWith({ supporting: ['r7', 'r8'], contradicting: ['r9'], explanation: 'Invented.', reasoning: '[r7] [r8] [r9]' })
    )

    expect(outcome.status).toBe('not-enough-evidence')
    expect(outcome.rating).toBeNull()
    expect(outcome.supporting).toEqual([])
    expect(outcome.contradicting).toEqual([])
    expect(outcome.reasoning).not.toMatch(/r[789]/)
  })
})

describe('createClaudeCliModelAdapter: the timeout', () => {
  async function timedOut(
    pid: number | undefined,
    killerScript?: Script
  ): Promise<{ error: AdapterError; fake: FakeSpawn; removed: string[] }> {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, pid, killerScript)
    const removed: string[] = []
    const adapter = adapterWith(
      installed(fake, {
        timeoutMs: 1_000,
        makeWorkDir: async () => 'C:\\work\\timeout',
        removeWorkDir: async (dir) => void removed.push(dir)
      })
    )

    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.claudeCalls()).toHaveLength(1)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    await vi.advanceTimersByTimeAsync(999)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    return { error: await pending, fake, removed }
  }

  it('ends the tree with taskkill, then the child, when the timer runs out, and rejects timeout with fixed text', async () => {
    const { error, fake, removed } = await timedOut(4242)

    expect(error.kind).toBe('timeout')
    expect(error.message).toBe('Claude CLI timed out')
    expectNoLeak(error)
    const [killer] = fake.killerCalls()
    expect(killer.command).toBe(KILLER_COMMAND)
    expect(killer.args).toEqual(['/pid', '4242', '/T', '/F'])
    expect(killer.options.windowsHide).toBe(true)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
    expect(removed).toEqual(['C:\\work\\timeout'])
  })

  it('starts the killer by an absolute path under the SystemRoot of the environment', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 4242)
    const adapter = adapterWith(
      installed(fake, { env: { ...TERMINAL_ENV, SystemRoot: 'D:\\Win' }, timeoutMs: 100, makeWorkDir: async () => 'C:\\w', removeWorkDir: async () => undefined })
    )

    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))
    await vi.advanceTimersByTimeAsync(100)
    await pending

    expect(fake.killerCalls()[0].command).toBe('D:\\Win\\System32\\taskkill.exe')
  })

  it('does not end the child itself, nor remove the folder, before the killer has ended: cmd.exe must still be there for it', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 4242, () => undefined)
    const removed: string[] = []
    const adapter = adapterWith(
      installed(fake, { timeoutMs: 1_000, makeWorkDir: async () => 'C:\\w', removeWorkDir: async (dir) => void removed.push(dir) })
    )
    let settled = false
    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() })).then((error) => {
      settled = true
      return error
    })

    await vi.advanceTimersByTimeAsync(1_000)

    expect(fake.killerCalls()).toHaveLength(1)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    expect(settled).toBe(false)
    expect(removed).toEqual([])

    fake.killerCalls()[0].child.closeWith(0)
    const error = await pending

    expect(error.kind).toBe('timeout')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
    expect(removed).toEqual(['C:\\w'])
  })

  it('ends the child itself, after the killer, when the killer fails to start or to run', async () => {
    const { error, fake } = await timedOut(77, ({ child }) => void child.emit('error', new Error('ENOENT taskkill')))

    expect(error.kind).toBe('timeout')
    expect(fake.killerCalls()).toHaveLength(1)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
  })

  it('ends the child itself when the killer cannot even be started (a throw from the spawn)', async () => {
    vi.useFakeTimers()
    const inner = fakeSpawn(hanging, 77)
    const spawn: SpawnFn = (command, args, options) => {
      if (isKiller(command)) throw Object.assign(new Error('spawn EACCES taskkill'), { code: 'EACCES' })
      return inner.spawn(command, args, options)
    }
    const adapter = adapterWith({
      env: TERMINAL_ENV,
      fileExists: disk(NPM_CMD),
      spawn,
      timeoutMs: 500,
      makeWorkDir: async () => 'C:\\w',
      removeWorkDir: async () => undefined
    })

    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))
    await vi.advanceTimersByTimeAsync(600)

    expect((await pending).kind).toBe('timeout')
    expect(inner.claudeCalls()[0].child.killCalls).toBe(1)
  })

  it('does not wait for a killer that never ends: after three seconds it ends the child itself and rejects', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 77, () => undefined)
    const removed: string[] = []
    const adapter = adapterWith(
      installed(fake, { timeoutMs: 1_000, makeWorkDir: async () => 'C:\\w', removeWorkDir: async (dir) => void removed.push(dir) })
    )

    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    expect(removed).toEqual([])
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).kind).toBe('timeout')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
    expect(removed).toEqual(['C:\\w'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends the child at once, with no killer, when it has no pid', async () => {
    const { error, fake } = await timedOut(undefined)

    expect(error.kind).toBe('timeout')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
    expect(fake.killerCalls()).toHaveLength(0)
  })

  it('ignores a late close, output and error after the timeout: it settles once and leaves nothing pending', async () => {
    const { fake, removed } = await timedOut(4242)
    const [call] = fake.claudeCalls()
    const kills = call.child.killCalls

    call.child.data(envelope(ANSWER))
    call.child.closeWith(0)
    expect(() => call.child.emit('error', new Error('late'))).not.toThrow()
    fake.killerCalls()[0].child.closeWith(0)
    await vi.advanceTimersByTimeAsync(10)

    expect(call.child.killCalls).toBe(kills)
    expect(fake.killerCalls()).toHaveLength(1)
    expect(removed).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses 55 seconds by default', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging)
    const adapter = adapterWith(installed(fake, { makeWorkDir: async () => 'C:\\w', removeWorkDir: async () => undefined }))

    const pending = failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))
    await vi.advanceTimersByTimeAsync(54_999)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).kind).toBe('timeout')
  })
})

describe('createClaudeCliModelAdapter: the output cap', () => {
  it('kills the child and rejects bad-response when the output passes the cap, counting bytes, and ignores later chunks', async () => {
    const fake = fakeSpawn(({ child }) => {
      child.data('x'.repeat(6))
      child.data('y'.repeat(6))
      child.data('z'.repeat(6))
      child.closeWith(0)
    }, 5150)
    const adapter = adapterWith(installed(fake, { maxOutputBytes: 10 }))

    const error = await failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Claude CLI output was too large')
    const [call] = fake.claudeCalls()
    expect(call.child.killCalls).toBe(1)
    expect(fake.killerCalls()).toHaveLength(1)
  })

  it('waits for the killer before ending the child when the output passes the cap', async () => {
    const fake = fakeSpawn(({ child }) => child.data('x'.repeat(20)), 5150, () => undefined)
    const pending = failureOf(adapterWith(installed(fake, { maxOutputBytes: 10 })).assess(REQUEST, { signal: liveSignal() }))

    await vi.waitFor(() => expect(fake.killerCalls()).toHaveLength(1))
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    fake.killerCalls()[0].child.closeWith(0)

    expect((await pending).kind).toBe('bad-response')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
  })

  it('counts bytes, not characters', async () => {
    const fake = fakeSpawn(({ child }) => {
      child.data(Buffer.from('é'.repeat(6), 'utf8')) // 6 characters, 12 bytes
      child.closeWith(0)
    })

    const error = await failureOf(adapterWith(installed(fake, { maxOutputBytes: 10 })).assess(REQUEST, { signal: liveSignal() }))

    // The same kind comes from unusable output, so the fixed text and the kill are what show the cap fired.
    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Claude CLI output was too large')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
  })

  it('accepts output of exactly the cap', async () => {
    const reply = envelope(ANSWER)
    const fake = fakeSpawn(replying(reply))

    await expect(
      adapterWith(installed(fake, { maxOutputBytes: Buffer.byteLength(reply) })).assess(REQUEST, { signal: liveSignal() })
    ).resolves.toBe(ANSWER)
  })

  it('defaults to the one-megabyte cap of the output reader', async () => {
    const big = Buffer.alloc(CLI_OUTPUT_MAX_BYTES + 1, 'a')
    const fake = fakeSpawn(({ child }) => {
      child.data(big)
      child.closeWith(0)
    })

    const error = await failureOf(adapterWith(installed(fake)).assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Claude CLI output was too large')
  })
})

describe('createClaudeCliModelAdapter: aborting', () => {
  it('rejects aborted before anything else when the signal is already aborted', async () => {
    const fake = fakeSpawn()
    const makeWorkDir = vi.fn(async () => 'C:\\w')
    const controller = new AbortController()
    controller.abort()

    const error = await failureOf(
      adapterWith(installed(fake, { makeWorkDir })).assess(REQUEST, { signal: controller.signal })
    )

    expect(error.kind).toBe('aborted')
    expect(error.message).toBe('Request aborted')
    expect(fake.calls).toHaveLength(0)
    expect(makeWorkDir).not.toHaveBeenCalled()
  })

  it('rejects aborted, not unavailable, for an aborted signal even when no program is found', async () => {
    const controller = new AbortController()
    controller.abort()

    const error = await failureOf(
      adapterWith({ env: TERMINAL_ENV, fileExists: disk() }).assess(REQUEST, { signal: controller.signal })
    )

    expect(error.kind).toBe('aborted')
  })

  it('kills the child and rejects aborted when the signal aborts while it runs, then removes its listener', async () => {
    const controller = new AbortController()
    const added = vi.spyOn(controller.signal, 'addEventListener')
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    const fake = fakeSpawn(hanging, 909)
    const removedDirs: string[] = []
    const adapter = adapterWith(
      installed(fake, { makeWorkDir: async () => 'C:\\w', removeWorkDir: async (dir) => void removedDirs.push(dir) })
    )

    const pending = failureOf(adapter.assess(REQUEST, { signal: controller.signal }))
    await vi.waitFor(() => expect(fake.claudeCalls()).toHaveLength(1))
    controller.abort()
    const error = await pending

    expect(error.kind).toBe('aborted')
    const [call] = fake.claudeCalls()
    expect(call.child.killCalls).toBe(1)
    expect(fake.killerCalls()[0].args).toEqual(['/pid', '909', '/T', '/F'])
    expect(removedDirs).toEqual(['C:\\w'])
    const listener = added.mock.calls.find(([type]) => type === 'abort')?.[1]
    expect(listener).toBeDefined()
    expect(removed.mock.calls.some(([type, handler]) => type === 'abort' && handler === listener)).toBe(true)

    // A second abort-shaped event after settling changes nothing.
    call.child.closeWith(1)
    expect(call.child.killCalls).toBe(1)
  })

  it('waits for the killer before ending the child, and before removing the folder, when the signal aborts', async () => {
    const controller = new AbortController()
    const fake = fakeSpawn(hanging, 909, () => undefined)
    const removedDirs: string[] = []
    const adapter = adapterWith(
      installed(fake, { makeWorkDir: async () => 'C:\\w', removeWorkDir: async (dir) => void removedDirs.push(dir) })
    )

    const pending = failureOf(adapter.assess(REQUEST, { signal: controller.signal }))
    await vi.waitFor(() => expect(fake.claudeCalls()).toHaveLength(1))
    controller.abort()

    expect(fake.killerCalls()).toHaveLength(1)
    expect(fake.claudeCalls()[0].child.killCalls).toBe(0)
    expect(removedDirs).toEqual([])
    fake.killerCalls()[0].child.closeWith(0)

    expect((await pending).kind).toBe('aborted')
    expect(fake.claudeCalls()[0].child.killCalls).toBe(1)
    expect(removedDirs).toEqual(['C:\\w'])
  })

  it('kills nothing and starts nothing when the signal aborts while the folder is being made', async () => {
    const controller = new AbortController()
    const fake = fakeSpawn()
    const removed: string[] = []
    const adapter = adapterWith(
      installed(fake, {
        makeWorkDir: async () => {
          controller.abort()
          return 'C:\\w'
        },
        removeWorkDir: async (dir) => void removed.push(dir)
      })
    )

    const error = await failureOf(adapter.assess(REQUEST, { signal: controller.signal }))

    expect(error.kind).toBe('aborted')
    expect(fake.calls).toHaveLength(0)
    expect(removed).toEqual(['C:\\w'])
  })
})

describe('createClaudeCliModelAdapter: no leaks and no logging', () => {
  it('keeps every failure message free of the claim, snippets, output text, the path and the key', async () => {
    const stdoutText = `STDOUT-TEXT ${REQUEST.claim} ${SENTINEL}`
    const failures: Array<{ kind: AdapterErrorKind; run: () => Promise<unknown> }> = [
      {
        kind: 'bad-response',
        run: () =>
          adapterWith(installed(fakeSpawn(replying(stdoutText, 0)), { env: { ...TERMINAL_ENV, CHECKFY_SEARCH_API_KEY: SENTINEL } })).assess(REQUEST, {
            signal: liveSignal()
          })
      },
      {
        kind: 'unavailable',
        run: () =>
          adapterWith(installed(fakeSpawn(replying(stdoutText, 2)), { env: { ...TERMINAL_ENV, CHECKFY_SEARCH_API_KEY: SENTINEL } })).assess(REQUEST, {
            signal: liveSignal()
          })
      },
      {
        kind: 'unavailable',
        run: () =>
          adapterWith({
            env: { ...TERMINAL_ENV, CHECKFY_SEARCH_API_KEY: SENTINEL },
            fileExists: disk(),
            spawn: fakeSpawn().spawn
          }).assess(REQUEST, { signal: liveSignal() })
      }
    ]

    for (const { kind, run } of failures) {
      const error = await failureOf(run())
      expect(error.kind).toBe(kind)
      expectNoLeak(error, 'STDOUT-TEXT')
    }
  })
})

describe('createClaudeCliModelAdapter: the model name', () => {
  it.each(['--help', 'a b', 'a"b', 'a&b', '-x', 'a;b', 'a\nb', 'a%b', 'a^b', 'a|b', 'a<b', 'a>b', '"', 'x'.repeat(65)])(
    'refuses %j when the adapter is made',
    (model) => {
      expect(() => createClaudeCliModelAdapter({ id: 'checkfy-default', model }, {})).toThrow('claude-cli: invalid model name')
    }
  )

  it.each(['', 'opus', 'claude-opus-5-5', 'opus[1m]', 'claude-sonnet-5-5', 'x'.repeat(64)])('accepts %j', (model) => {
    expect(createClaudeCliModelAdapter({ id: 'checkfy-default', model }, {}).providerId).toBe('checkfy-default')
  })
})

describe('createClaudeCliModelAdapter: its own defaults', () => {
  it('keeps the model call toolless: an empty tool list, and no word that would switch a tool on', () => {
    const toolsAt = CLAUDE_CLI_FLAGS.indexOf('--tools')
    expect(toolsAt).toBeGreaterThanOrEqual(0)
    expect(CLAUDE_CLI_FLAGS[toolsAt + 1]).toBe('')
    for (const word of ['--allowedTools', '--allowed-tools', 'WebSearch', 'WebFetch', 'default']) {
      expect(CLAUDE_CLI_FLAGS).not.toContain(word)
    }
  })

  it('has a flag list that holds no user text and no secret', () => {
    expect(CLAUDE_CLI_FLAGS).toEqual([
      '-p',
      '--output-format',
      'json',
      '--tools',
      '',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--strict-mcp-config'
    ])
  })
})
