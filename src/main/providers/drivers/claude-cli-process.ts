import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { promises as fsPromises, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { AdapterError } from '../../check/adapters'
import {
  childEnvironment,
  planLaunch,
  processKillerCommand,
  resolveClaudeExecutable,
  type EnvLike,
  type LaunchPlan
} from './claude-cli-executable'
import { CLI_OUTPUT_MAX_BYTES } from './claude-cli-output'

// The one place that starts the installed `claude -p` program for a check, and that ends it: the model call and the
// search call both run through it, so they share the same start, timeout, output cap, abort and process-tree kill.
// What the program printed is read by a reader the caller supplies; this file never looks inside it, beyond cutting
// it into lines.
//
// Every message below is fixed text. It never holds the claim, the prompt, what the program printed, a path or the
// message of a caught error, and this module never logs.

/** How long the process killer may take before the plain kill runs anyway. */
const KILL_WAIT_MS = 3_000

/** The part of a child process this module uses, so a test can stand in for it. */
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
  /** When set, it replaces the timeout the caller asks for. */
  timeoutMs?: number
  maxOutputBytes?: number
}

type LineReader<T> = (line: string) => ReaderStep<T>

/** What a reader decides after each step: read on, finish with a value, or finish with an error. */
export type ReaderStep<T> =
  | { kind: 'continue' }
  | { kind: 'done'; value: T }
  | { kind: 'fail'; error: AdapterError }

export interface CliOutputReader<T> {
  /** Called with each complete stdout line, without its \n or \r\n. `done` or `fail` ends the program tree first, then settles. */
  line?(line: string): ReaderStep<T>
  /** Called once, when the program closed before the reader finished. */
  close(stdout: string, exitCode: number | null): Exclude<ReaderStep<T>, { kind: 'continue' }>
}

export interface ProgramRun<T> {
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
  reader: CliOutputReader<T>
}

export interface ClaudeCliCall<T> {
  flags: readonly string[]
  prompt: string
  signal: AbortSignal
  timeoutMs: number
  reader: CliOutputReader<T>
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
export function endProcessTree(child: ClaudeChild, spawn: SpawnFn, killer: string): Promise<void> {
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

/**
 * Starts the program and settles exactly once: with the value its reader decides on, or with an `AdapterError`.
 * The reader sees stdout as whole lines while the program runs, and as one string when the program closes. A
 * decision made while the program still runs ends its process tree before the promise settles, so the caller
 * removes the working folder only after the tree is gone.
 */
export function runClaudeProgram<T>(run: ProgramRun<T>): Promise<T> {
  const { plan, dir, prompt, env, spawn, killer, signal, timeoutMs, maxOutputBytes, reader } = run

  return new Promise<T>((resolve, reject) => {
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

    /** Settles on a decision and says whether it did. A reader that throws is a failed read, never an uncaught error. */
    function decide(read: () => ReaderStep<T>, stopProgram: boolean): boolean {
      let step: ReaderStep<T>
      try {
        step = read()
      } catch {
        step = { kind: 'fail', error: new AdapterError('bad-response', 'Claude CLI answer was not usable') }
      }
      if (step.kind === 'done') {
        const { value } = step
        finish(() => resolve(value), stopProgram)
        return true
      }
      if (step.kind === 'fail') {
        const { error } = step
        finish(() => reject(error), stopProgram)
        return true
      }
      return false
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
    const readLine = reader.line?.bind(reader)
    // A character split between two chunks stays whole: the decoder holds back an unfinished one.
    const decoder = new StringDecoder('utf8')
    let tail = ''

    /** Cuts decoded text into lines. Returns true once a line has settled the run, so the rest is not read. */
    const feed = (read: LineReader<T>, text: string): boolean => {
      // A chunk with no line end only lengthens the open line. Joining and splitting it again for every chunk would
      // cost time quadratic in the line's length when the chunks are small.
      if (!text.includes('\n')) {
        tail += text
        return false
      }
      const pieces = (tail + text).split('\n')
      tail = pieces.pop() ?? ''
      for (const piece of pieces) {
        const line = piece.endsWith('\r') ? piece.slice(0, -1) : piece
        if (decide(() => read(line), true)) return true
      }
      return false
    }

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
        if (readLine !== undefined) feed(readLine, decoder.write(bytes))
      })

      // Not 'exit': the output may not all have arrived when the program exits.
      running.on('close', (code) => {
        if (settled) return
        // The program is gone, so a decision from here on needs no tree to be ended.
        if (readLine !== undefined) {
          const rest = tail + decoder.end()
          tail = ''
          // A final line without its newline is still a line: dropping it would lose the last event of a stream.
          const unfinished = rest.endsWith('\r') ? rest.slice(0, -1) : rest
          if (unfinished !== '' && decide(() => readLine(unfinished), false)) return
        }
        decide(() => reader.close(Buffer.concat(chunks).toString('utf8'), code), false)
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

/** The shared body of every call to the installed program: find it, start it in an empty folder, read it, clean up. */
export async function callClaudeCli<T>(call: ClaudeCliCall<T>, deps: ClaudeCliDeps): Promise<T> {
  const env = deps.env ?? {}
  const spawn = deps.spawn ?? defaultSpawn
  const fileExists = deps.fileExists ?? defaultFileExists
  const makeWorkDir = deps.makeWorkDir ?? defaultMakeWorkDir
  const removeWorkDir = deps.removeWorkDir ?? defaultRemoveWorkDir
  const timeoutMs = deps.timeoutMs ?? call.timeoutMs
  const maxOutputBytes = deps.maxOutputBytes ?? CLI_OUTPUT_MAX_BYTES
  const { signal } = call

  if (signal.aborted) throw aborted()

  const executable = resolveClaudeExecutable(env, fileExists)
  if (executable === null) throw new AdapterError('unavailable', 'Claude CLI was not found')
  const plan = planLaunch(executable, call.flags, env)
  if (plan === null) throw couldNotStart()
  const killer = processKillerCommand(env)

  let dir: string
  try {
    dir = await makeWorkDir()
  } catch {
    throw new AdapterError('bad-response', 'Could not prepare a working folder')
  }

  try {
    return await runClaudeProgram({
      plan,
      dir,
      prompt: call.prompt,
      env,
      spawn,
      killer,
      signal,
      timeoutMs,
      maxOutputBytes,
      reader: call.reader
    })
  } finally {
    try {
      await removeWorkDir(dir)
    } catch {
      // An empty temp folder left behind is harmless; a failed removal never changes the outcome.
    }
  }
}
