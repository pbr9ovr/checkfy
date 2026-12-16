import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { promises as fsPromises, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AdapterError, type AssessmentRequest, type ModelAdapter } from '../../check/adapters'
import { ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserMessage } from '../../check/prompt'
import { CLAUDE_MODEL_NAME_PATTERN, type ModelProviderConfig } from '../config'
import {
  childEnvironment,
  planLaunch,
  processKillerCommand,
  resolveClaudeExecutable,
  type EnvLike,
  type LaunchPlan
} from './claude-cli-executable'
import { CLI_OUTPUT_MAX_BYTES, readCliReply } from './claude-cli-output'

// Runs the installed `claude -p` once per check, on the user's own login instead of an API key. The program is
// given the prompt on stdin, no tools at all and an empty folder to run in, so the model only reasons over the
// search results it is handed. It returns the reply text UNPARSED: the pipeline's own parser, citation check and
// rating do all the rest.
//
// Every message below is fixed text. It never holds the claim, the prompt, what the program printed, a path or
// the message of a caught error, and this driver never logs.

/** The flags that never change. Nothing the user wrote and nothing from the search results can reach them. */
export const CLAUDE_CLI_FLAGS: readonly string[] = [
  '-p',
  '--output-format',
  'json',
  // An empty list switches every tool off: no web search, no file access, no shell.
  '--tools',
  '',
  '--no-session-persistence',
  '--disable-slash-commands',
  // With no MCP config named, this loads no MCP server.
  '--strict-mcp-config'
]

// The bare mode is not used: it also skips the keychain and sign-in reads, which would break a login-based run.

const DEFAULT_TIMEOUT_MS = 55_000
/** How long the process killer may take before the plain kill runs anyway. */
const KILL_WAIT_MS = 3_000

/** The part of a child process this driver uses, so a test can stand in for it. */
export interface ClaudeChild {
  readonly pid?: number
  readonly stdin: {
    end(data: string): unknown
    on(event: 'error', listener: (error: Error) => void): unknown
  }
  readonly stdout: {
    on(event: 'data', listener: (chunk: Buffer | string) => void): unknown
  }
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'close', listener: (code: number | null) => void): unknown
  kill(): unknown
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ClaudeChild

export interface ClaudeCliDeps {
  /** The environment to read PATH, APPDATA, USERPROFILE, ComSpec and CHECKFY_CLAUDE_PATH from, and to derive the child's from. Default: {} (nothing is found). The entry point supplies the real one. */
  env?: EnvLike
  spawn?: SpawnFn
  fileExists?: (absolutePath: string) => boolean
  makeWorkDir?: () => Promise<string>
  removeWorkDir?: (dir: string) => Promise<void>
  timeoutMs?: number
  maxOutputBytes?: number
}

const INERT_PIPE = { on: () => undefined, end: () => undefined }

const defaultSpawn: SpawnFn = (command, args, options) => {
  const child = nodeSpawn(command, [...args], options)
  // The real child is wrapped, never changed: Node itself calls `stdin.destroy()` on it when it exits, so a stand-in
  // stored on it would throw there. A child started with its pipes ignored (the process killer) has none.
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

function defaultFileExists(absolutePath: string): boolean {
  try {
    return statSync(absolutePath).isFile()
  } catch {
    return false
  }
}

function defaultMakeWorkDir(): Promise<string> {
  return fsPromises.mkdtemp(join(tmpdir(), 'checkfy-claude-'))
}

function defaultRemoveWorkDir(dir: string): Promise<void> {
  return fsPromises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

function noop(): void {
  // Deliberately empty: a listener whose only job is to keep an event from being thrown.
}

function aborted(): AdapterError {
  return new AdapterError('aborted', 'Request aborted')
}

function couldNotStart(): AdapterError {
  return new AdapterError('unavailable', 'Claude CLI could not be started')
}

/**
 * Ends the program and the processes it started, and resolves once that is done (or after a short wait). A `.cmd`
 * shim runs through `cmd.exe`, and the real program is its child. `taskkill /T` walks the tree from `cmd.exe`, so
 * `cmd.exe` must still be alive when it starts: ending it first leaves the program running, still holding the
 * working folder and the user's quota. So the plain kill only runs after the killer has ended, as a fallback, or at
 * once when there is no pid to give it. Never rejects, and safe to call more than once.
 */
function endProcessTree(child: ClaudeChild, spawn: SpawnFn, killer: string): Promise<void> {
  return new Promise<void>((resolve) => {
    let ended = false
    let waiter: ReturnType<typeof setTimeout> | undefined

    const finishWithPlainKill = (): void => {
      if (ended) return
      ended = true
      clearTimeout(waiter)
      try {
        child.kill()
      } catch {
        // The program may already be gone.
      }
      resolve()
    }

    if (typeof child.pid !== 'number') {
      finishWithPlainKill()
      return
    }
    try {
      const tool = spawn(killer, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      tool.on('error', finishWithPlainKill)
      tool.on('close', finishWithPlainKill)
      if (!ended) waiter = setTimeout(finishWithPlainKill, KILL_WAIT_MS)
    } catch {
      finishWithPlainKill()
    }
  })
}

interface RunSettings {
  plan: LaunchPlan
  dir: string
  prompt: string
  env: EnvLike
  spawn: SpawnFn
  /** The process killer's command. */
  killer: string
  signal: AbortSignal
  timeoutMs: number
  maxOutputBytes: number
}

/** Starts the program and settles exactly once: with its reply text, or with an `AdapterError`. */
function runProgram(settings: RunSettings): Promise<string> {
  const { plan, dir, prompt, env, spawn, killer, signal, timeoutMs, maxOutputBytes } = settings

  return new Promise<string>((resolve, reject) => {
    let settled = false
    let child: ClaudeChild | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    const onAbort = (): void => finish(() => reject(aborted()), true)

    function finish(outcome: () => void, stopProgram: boolean): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (stopProgram && child !== null) {
        // The outcome waits for the tree to be gone, so the caller removes the working folder only after that.
        void endProcessTree(child, spawn, killer).then(outcome)
        return
      }
      outcome()
    }

    if (signal.aborted) {
      reject(aborted())
      return
    }

    try {
      child = spawn(plan.command, plan.args, {
        cwd: dir,
        env: childEnvironment(env),
        // The error stream is never read, buffered or logged.
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        windowsVerbatimArguments: plan.windowsVerbatimArguments,
        shell: false
      })
    } catch {
      // Node refuses to start a `.cmd` without a shell by throwing, not by an event.
      reject(couldNotStart())
      return
    }
    const running = child

    const chunks: Buffer[] = []
    let received = 0

    try {
      running.on('error', () => finish(() => reject(couldNotStart()), true))

      running.stdout.on('data', (chunk) => {
        if (settled) return
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
        received += bytes.length
        if (received > maxOutputBytes) {
          finish(() => reject(new AdapterError('bad-response', 'Claude CLI output was too large')), true)
          return
        }
        chunks.push(bytes)
      })

      // Not 'exit': the output may not all have arrived when the program exits.
      running.on('close', (code) => {
        if (settled) return
        const reply = readCliReply(Buffer.concat(chunks).toString('utf8'), code)
        if (reply.ok) {
          finish(() => resolve(reply.text), false)
          return
        }
        const error =
          reply.kind === 'unavailable'
            ? new AdapterError('unavailable', 'Claude CLI is not signed in or not ready')
            : reply.kind === 'rate-limited'
              ? new AdapterError('rate-limited', 'Claude CLI rate limit reached')
              : new AdapterError('bad-response', 'Claude CLI answer was not usable')
        finish(() => reject(error), false)
      })

      timer = setTimeout(() => finish(() => reject(new AdapterError('timeout', 'Claude CLI timed out')), true), timeoutMs)
      signal.addEventListener('abort', onAbort, { once: true })

      // A program that exits before it reads (not signed in) makes the pipe emit EPIPE. Without a listener that is
      // an uncaught exception in the main process.
      running.stdin.on('error', noop)
      running.stdin.end(prompt)
    } catch {
      finish(() => reject(couldNotStart()), true)
    }
  })
}

export function createClaudeCliModelAdapter(
  config: Pick<ModelProviderConfig, 'id' | 'model'>,
  deps: ClaudeCliDeps = {}
): ModelAdapter {
  if (config.model !== '' && !CLAUDE_MODEL_NAME_PATTERN.test(config.model)) throw new Error('claude-cli: invalid model name')

  const env = deps.env ?? {}
  const spawn = deps.spawn ?? defaultSpawn
  const fileExists = deps.fileExists ?? defaultFileExists
  const makeWorkDir = deps.makeWorkDir ?? defaultMakeWorkDir
  const removeWorkDir = deps.removeWorkDir ?? defaultRemoveWorkDir
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = deps.maxOutputBytes ?? CLI_OUTPUT_MAX_BYTES
  const flags = config.model === '' ? [...CLAUDE_CLI_FLAGS] : [...CLAUDE_CLI_FLAGS, '--model', config.model]

  return {
    providerId: config.id,
    async assess(request: AssessmentRequest, options: { signal: AbortSignal }): Promise<string> {
      const { signal } = options
      if (signal.aborted) throw aborted()

      const executable = resolveClaudeExecutable(env, fileExists)
      if (executable === null) throw new AdapterError('unavailable', 'Claude CLI was not found')
      const plan = planLaunch(executable, flags, env)
      if (plan === null) throw couldNotStart()
      const killer = processKillerCommand(env)

      let dir: string
      try {
        dir = await makeWorkDir()
      } catch {
        throw new AdapterError('bad-response', 'Could not prepare a working folder')
      }

      try {
        const prompt = ASSESSMENT_SYSTEM_PROMPT + '\n\n' + buildAssessmentUserMessage(request)
        return await runProgram({ plan, dir, prompt, env, spawn, killer, signal, timeoutMs, maxOutputBytes })
      } finally {
        try {
          await removeWorkDir(dir)
        } catch {
          // An empty temp folder left behind is harmless; a failed removal never changes the outcome.
        }
      }
    }
  }
}
