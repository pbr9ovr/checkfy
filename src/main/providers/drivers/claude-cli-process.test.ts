import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdapterError } from '../../check/adapters'
import type { EnvLike, LaunchPlan } from './claude-cli-executable'
import {
  callClaudeCli,
  runClaudeProgram,
  type ClaudeChild,
  type CliOutputReader,
  type ProgramRun,
  type ReaderStep,
  type SpawnFn
} from './claude-cli-process'

const NPM_CMD = 'C:\\Users\\tester\\AppData\\Roaming\\npm\\claude.cmd'
const COMSPEC = 'C:\\Windows\\System32\\cmd.exe'
const TERMINAL_ENV: EnvLike = {
  Path: 'C:\\Windows\\System32',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\tester',
  ComSpec: COMSPEC
}
const KILLER_COMMAND = 'C:\\Windows\\System32\\taskkill.exe'
const PLAN: LaunchPlan = { command: 'claude', args: ['-p'], windowsVerbatimArguments: false }

/** A stand-in for a child process. It is an EventEmitter, so an `error` nobody listens to throws, as in Node. */
class FakeChild extends EventEmitter {
  readonly pid: number | undefined
  readonly stdinEvents = new EventEmitter()
  readonly stdoutEvents = new EventEmitter()
  readonly writes: string[] = []
  killCalls = 0

  readonly stdin = {
    on: (event: 'error', listener: (error: Error) => void): unknown => this.stdinEvents.on(event, listener),
    end: (data: string): void => void this.writes.push(data)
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
  child: FakeChild
}

type Script = (call: SpawnCall) => void

interface FakeSpawn {
  spawn: SpawnFn
  calls: SpawnCall[]
  programCalls: () => SpawnCall[]
  killerCalls: () => SpawnCall[]
}

function isKiller(command: string): boolean {
  return /taskkill\.exe$/i.test(command)
}

/** The process killer ends at once and well. */
const killerEndsAtOnce: Script = ({ child }) => child.closeWith(0)
/** The process killer is held open: a test closes it when it wants the tree to be gone. */
const killerHeldOpen: Script = () => undefined
const hanging: Script = () => undefined

/** `script` runs a microtask after the program is started, once its listeners are attached. */
function fakeSpawn(script: Script = hanging, pid?: number, killerScript: Script = killerEndsAtOnce): FakeSpawn {
  const calls: SpawnCall[] = []
  const spawn: SpawnFn = (command, args) => {
    const killer = isKiller(command)
    const child = new FakeChild(killer ? undefined : pid)
    const call: SpawnCall = { command, args, child }
    calls.push(call)
    void Promise.resolve().then(() => (killer ? killerScript(call) : script(call)))
    return child as ClaudeChild
  }
  return {
    spawn,
    calls,
    programCalls: () => calls.filter((call) => !isKiller(call.command)),
    killerCalls: () => calls.filter((call) => isKiller(call.command))
  }
}

/** A reader that records every line, and decides on the line that `decideOn` picks. */
interface RecordingReader extends CliOutputReader<string> {
  lines: string[]
  closes: Array<{ stdout: string; exitCode: number | null }>
}

function recordingReader(
  decideOn: (line: string) => ReaderStep<string> = () => ({ kind: 'continue' }),
  onClose: CliOutputReader<string>['close'] = (stdout) => ({ kind: 'done', value: `closed:${stdout}` })
): RecordingReader {
  const reader: RecordingReader = {
    lines: [],
    closes: [],
    line(line) {
      reader.lines.push(line)
      return decideOn(line)
    },
    close(stdout, exitCode) {
      reader.closes.push({ stdout, exitCode })
      return onClose(stdout, exitCode)
    }
  }
  return reader
}

function runOf(
  fake: FakeSpawn,
  reader: CliOutputReader<string>,
  extra: Partial<ProgramRun<string>> = {}
): ProgramRun<string> {
  return {
    plan: PLAN,
    dir: 'C:\\work\\a',
    prompt: 'the prompt',
    env: TERMINAL_ENV,
    spawn: fake.spawn,
    killer: KILLER_COMMAND,
    signal: new AbortController().signal,
    timeoutMs: 10_000,
    maxOutputBytes: 1_000,
    reader,
    ...extra
  }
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

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('runClaudeProgram: reading lines', () => {
  it('delivers complete lines in order, keeps a partial tail for the next chunk, and writes the prompt to stdin', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('one\ntw')
      child.data('o\nthree\n')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.lines).toEqual(['one', 'two', 'three'])
    expect(fake.programCalls()[0].child.writes).toEqual(['the prompt'])
  })

  it('joins one long line that arrives in many small chunks with no line end, and still finds the next line', async () => {
    const reader = recordingReader()
    const long = 'x'.repeat(3_000)
    const fake = fakeSpawn(({ child }) => {
      child.data('ab')
      for (let at = 0; at < long.length; at += 7) child.data(long.slice(at, at + 7))
      child.data('cd\r\nthree')
      child.data('\nfour')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader, { maxOutputBytes: 100_000 }))

    expect(reader.lines).toEqual([`ab${long}cd`, 'three', 'four'])
  })

  it('keeps a multi-byte character whole when its bytes are split between two chunks', async () => {
    const reader = recordingReader()
    const euro = Buffer.from('€', 'utf8')
    const accent = Buffer.from('é', 'utf8')
    const fake = fakeSpawn(({ child }) => {
      child.data(Buffer.concat([Buffer.from('a'), euro.subarray(0, 1)]))
      child.data(Buffer.concat([euro.subarray(1), Buffer.from('b\nc'), accent.subarray(0, 1)]))
      child.data(Buffer.concat([accent.subarray(1), Buffer.from('\n')]))
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.lines).toEqual(['a€b', 'cé'])
  })

  it('accepts a chunk that is a string', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('é\n')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.lines).toEqual(['é'])
  })

  it('strips a \\r\\n line ending, and only one trailing \\r', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('one\r\ntwo\r\r\n\r\nfour\n')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.lines).toEqual(['one', 'two\r', '', 'four'])
  })

  it('delivers a final line with no newline when the program closes, before close() is asked', async () => {
    const order: string[] = []
    const reader = recordingReader(
      (line) => {
        order.push(`line:${line}`)
        return { kind: 'continue' }
      },
      (stdout) => {
        order.push('close')
        return { kind: 'done', value: stdout }
      }
    )
    const fake = fakeSpawn(({ child }) => {
      child.data('first\nlast')
      child.closeWith(0)
    })

    const value = await runClaudeProgram(runOf(fake, reader))

    expect(order).toEqual(['line:first', 'line:last', 'close'])
    expect(value).toBe('first\nlast')
  })

  it('does not deliver an empty final line when the output ended with a newline', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('only\n')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.lines).toEqual(['only'])
  })

  it('hands close() the whole stdout and the exit code', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('a\nb')
      child.data('\nc')
      child.closeWith(3)
    })

    await runClaudeProgram(runOf(fake, reader))

    expect(reader.closes).toEqual([{ stdout: 'a\nb\nc', exitCode: 3 }])
  })

  it('works with a reader that has no line method', async () => {
    const closes: string[] = []
    const reader: CliOutputReader<string> = {
      close(stdout) {
        closes.push(stdout)
        return { kind: 'done', value: stdout }
      }
    }
    const fake = fakeSpawn(({ child }) => {
      child.data('x\ny')
      child.closeWith(0)
    })

    expect(await runClaudeProgram(runOf(fake, reader))).toBe('x\ny')
    expect(closes).toEqual(['x\ny'])
  })

  it('rejects with the error close() returns', async () => {
    const reader = recordingReader(undefined, () => ({ kind: 'fail', error: new AdapterError('rate-limited', 'slow down') }))
    const fake = fakeSpawn(({ child }) => child.closeWith(1))

    const error = await failureOf(runClaudeProgram(runOf(fake, reader)))

    expect(error.kind).toBe('rate-limited')
    expect(error.message).toBe('slow down')
  })

  it('settles with a final unterminated line that decides, without asking close()', async () => {
    const reader = recordingReader((line) => (line === 'end' ? { kind: 'done', value: 'from-line' } : { kind: 'continue' }))
    const fake = fakeSpawn(({ child }) => {
      child.data('start\nend')
      child.closeWith(0)
    })

    expect(await runClaudeProgram(runOf(fake, reader))).toBe('from-line')
    expect(reader.closes).toEqual([])
    // The program had already closed: there is no tree left to end.
    expect(fake.killerCalls()).toHaveLength(0)
    expect(fake.programCalls()[0].child.killCalls).toBe(0)
  })
})

describe('runClaudeProgram: an early decision from line()', () => {
  it('resolves on done only after the tree is ended: the plain kill waits for the killer to close', async () => {
    const reader = recordingReader((line) => (line === 'enough' ? { kind: 'done', value: 'early' } : { kind: 'continue' }))
    const fake = fakeSpawn(({ child }) => child.data('enough\nmore\n'), 4242, killerHeldOpen)
    let settled = false
    const pending = runClaudeProgram(runOf(fake, reader)).then((value) => {
      settled = true
      return value
    })

    await vi.waitFor(() => expect(fake.killerCalls()).toHaveLength(1))
    expect(fake.killerCalls()[0].command).toBe(KILLER_COMMAND)
    expect(fake.killerCalls()[0].args).toEqual(['/pid', '4242', '/T', '/F'])
    expect(fake.programCalls()[0].child.killCalls).toBe(0)
    expect(settled).toBe(false)

    fake.killerCalls()[0].child.closeWith(0)

    expect(await pending).toBe('early')
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
  })

  it('rejects on fail with that error, after the tree is ended', async () => {
    const error = new AdapterError('bad-response', 'the reader said no')
    const reader = recordingReader(() => ({ kind: 'fail', error }))
    const fake = fakeSpawn(({ child }) => child.data('bad\n'), 99, killerHeldOpen)
    let settled = false
    const pending = failureOf(runClaudeProgram(runOf(fake, reader))).then((caught) => {
      settled = true
      return caught
    })

    await vi.waitFor(() => expect(fake.killerCalls()).toHaveLength(1))
    expect(fake.programCalls()[0].child.killCalls).toBe(0)
    expect(settled).toBe(false)

    fake.killerCalls()[0].child.closeWith(0)

    expect(await pending).toBe(error)
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
  })

  it('delivers no more lines and never calls close() after an early done', async () => {
    const reader = recordingReader((line) => (line === 'a' ? { kind: 'done', value: 'a-done' } : { kind: 'continue' }))
    const fake = fakeSpawn(({ child }) => child.data('a\nb\n'), 7)

    expect(await runClaudeProgram(runOf(fake, reader))).toBe('a-done')

    const [call] = fake.programCalls()
    call.child.data('c\nd\n')
    call.child.closeWith(0)

    expect(reader.lines).toEqual(['a'])
    expect(reader.closes).toEqual([])
  })

  it('stops reading the lines of one chunk once a line has decided', async () => {
    const reader = recordingReader((line) => (line === 'b' ? { kind: 'done', value: 'b-done' } : { kind: 'continue' }))
    const fake = fakeSpawn(({ child }) => child.data('a\nb\nc\nd\n'), 7)

    expect(await runClaudeProgram(runOf(fake, reader))).toBe('b-done')
    expect(reader.lines).toEqual(['a', 'b'])
  })

  it('turns a reader that throws into a fixed bad-response, never an uncaught error', async () => {
    const reader = recordingReader(() => {
      throw new Error('boom with the claim text')
    })
    const fake = fakeSpawn(({ child }) => child.data('x\n'), 7)

    const error = await failureOf(runClaudeProgram(runOf(fake, reader)))

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Claude CLI answer was not usable')
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
  })

  it('ends the program itself at once when it has no pid', async () => {
    const reader = recordingReader(() => ({ kind: 'done', value: 'v' }))
    const fake = fakeSpawn(({ child }) => child.data('x\n'), undefined)

    expect(await runClaudeProgram(runOf(fake, reader))).toBe('v')
    expect(fake.killerCalls()).toHaveLength(0)
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
  })
})

describe('runClaudeProgram: the output cap', () => {
  it('counts the bytes of the chunks, not their characters, and ends the tree', async () => {
    const reader = recordingReader()
    // 400 euro signs are 400 characters but 1200 bytes: over a cap of 1000 bytes.
    const fake = fakeSpawn(({ child }) => child.data(Buffer.from('€'.repeat(400), 'utf8')), 4242)

    const error = await failureOf(runClaudeProgram(runOf(fake, reader, { maxOutputBytes: 1_000 })))

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Claude CLI output was too large')
    expect(fake.killerCalls()).toHaveLength(1)
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
    expect(reader.closes).toEqual([])
  })

  it('accepts output of exactly the cap', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      child.data('x'.repeat(999) + '\n')
      child.closeWith(0)
    })

    await runClaudeProgram(runOf(fake, reader, { maxOutputBytes: 1_000 }))

    expect(reader.closes).toHaveLength(1)
  })
})

describe('runClaudeProgram: abort, timeout and start-up', () => {
  it('rejects aborted without starting anything when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const fake = fakeSpawn()

    const error = await failureOf(runClaudeProgram(runOf(fake, recordingReader(), { signal: controller.signal })))

    expect(error.kind).toBe('aborted')
    expect(error.message).toBe('Request aborted')
    expect(fake.calls).toHaveLength(0)
  })

  it('rejects aborted while running, after running the killer with the pid, then ends the child', async () => {
    const controller = new AbortController()
    const fake = fakeSpawn(hanging, 4242, killerHeldOpen)
    let settled = false
    const pending = failureOf(runClaudeProgram(runOf(fake, recordingReader(), { signal: controller.signal }))).then((error) => {
      settled = true
      return error
    })
    await vi.waitFor(() => expect(fake.programCalls()).toHaveLength(1))

    controller.abort()

    await vi.waitFor(() => expect(fake.killerCalls()).toHaveLength(1))
    expect(fake.killerCalls()[0].command).toBe(KILLER_COMMAND)
    expect(fake.killerCalls()[0].args).toEqual(['/pid', '4242', '/T', '/F'])
    expect(fake.programCalls()[0].child.killCalls).toBe(0)
    expect(settled).toBe(false)

    fake.killerCalls()[0].child.closeWith(0)
    const error = await pending

    expect(error.kind).toBe('aborted')
    expect(error.message).toBe('Request aborted')
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
  })

  it('rejects timeout with fixed text when the timer runs out, and leaves no timer behind', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 4242)
    const pending = failureOf(runClaudeProgram(runOf(fake, recordingReader(), { timeoutMs: 1_000 })))

    await vi.advanceTimersByTimeAsync(999)
    expect(fake.killerCalls()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    const error = await pending

    expect(error.kind).toBe('timeout')
    expect(error.message).toBe('Claude CLI timed out')
    expect(fake.killerCalls()).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects unavailable when the program cannot be started (a throw from the spawn)', async () => {
    const spawn: SpawnFn = () => {
      throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' })
    }

    const error = await failureOf(runClaudeProgram(runOf({ spawn } as FakeSpawn, recordingReader())))

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI could not be started')
  })

  it('rejects unavailable on an error event of the program', async () => {
    const fake = fakeSpawn(({ child }) => void child.emit('error', new Error('ENOENT')), 5)

    const error = await failureOf(runClaudeProgram(runOf(fake, recordingReader())))

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI could not be started')
  })

  it('has a no-op error listener on stdin, so an EPIPE from a program that never reads cannot throw', async () => {
    const reader = recordingReader()
    const fake = fakeSpawn(({ child }) => {
      expect(() => child.stdinEvents.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow()
      child.closeWith(1)
    })

    await runClaudeProgram(runOf(fake, reader))
  })

  it('runs the program in the work folder with the pipes and flags that keep its error stream unread', async () => {
    const seen: Array<Parameters<SpawnFn>[2]> = []
    const inner = fakeSpawn(({ child }) => child.closeWith(0))
    const spawn: SpawnFn = (command, args, options) => {
      seen.push(options)
      return inner.spawn(command, args, options)
    }

    await runClaudeProgram(runOf({ ...inner, spawn }, recordingReader()))

    expect(seen[0].cwd).toBe('C:\\work\\a')
    expect(seen[0].stdio).toEqual(['pipe', 'pipe', 'ignore'])
    expect(seen[0].windowsHide).toBe(true)
    expect(seen[0].shell).toBe(false)
  })
})

describe('callClaudeCli', () => {
  const reader = (): RecordingReader => recordingReader()
  const dirs = { makeWorkDir: async () => 'C:\\work\\x' }

  function call(signal: AbortSignal = new AbortController().signal, timeoutMs = 20_000) {
    return { flags: ['-p'] as const, prompt: 'the prompt', signal, timeoutMs, reader: reader() }
  }

  it('rejects unavailable with fixed text when no claude program is found, and makes no folder', async () => {
    const fake = fakeSpawn()
    const makeWorkDir = vi.fn(async () => 'C:\\work\\x')

    const error = await failureOf(
      callClaudeCli(call(), { env: TERMINAL_ENV, fileExists: () => false, spawn: fake.spawn, makeWorkDir })
    )

    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('Claude CLI was not found')
    expect(makeWorkDir).not.toHaveBeenCalled()
    expect(fake.calls).toHaveLength(0)
  })

  it('rejects aborted before anything else when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const fileExists = vi.fn(() => true)

    const error = await failureOf(callClaudeCli(call(controller.signal), { env: TERMINAL_ENV, fileExists }))

    expect(error.kind).toBe('aborted')
    expect(error.message).toBe('Request aborted')
    expect(fileExists).not.toHaveBeenCalled()
  })

  it('rejects bad-response with fixed text when the work folder cannot be made', async () => {
    const fake = fakeSpawn()

    const error = await failureOf(
      callClaudeCli(call(), {
        env: TERMINAL_ENV,
        fileExists: (path) => path === NPM_CMD,
        spawn: fake.spawn,
        makeWorkDir: () => Promise.reject(new Error('EACCES C:\\Users\\tester\\Temp'))
      })
    )

    expect(error.kind).toBe('bad-response')
    expect(error.message).toBe('Could not prepare a working folder')
    expect(fake.calls).toHaveLength(0)
  })

  it('starts the found program through the shared runner and resolves with the reader value', async () => {
    const fake = fakeSpawn(({ child }) => {
      child.data('hello\n')
      child.closeWith(0)
    })
    const given = call()

    const value = await callClaudeCli(given, { env: TERMINAL_ENV, fileExists: (path) => path === NPM_CMD, spawn: fake.spawn, ...dirs, removeWorkDir: async () => undefined })

    expect(value).toBe('closed:hello\n')
    expect(given.reader.lines).toEqual(['hello'])
    // A `.cmd` shim runs through the command interpreter, with the flags in its one command line.
    expect(fake.programCalls()[0].command).toBe(COMSPEC)
    expect(fake.programCalls()[0].args[3]).toContain('-p')
    expect(fake.programCalls()[0].child.writes).toEqual(['the prompt'])
  })

  it('lets deps.timeoutMs override the call timeout', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 11)
    const pending = failureOf(
      callClaudeCli(call(undefined, 60_000), {
        env: TERMINAL_ENV,
        fileExists: (path) => path === NPM_CMD,
        spawn: fake.spawn,
        timeoutMs: 500,
        ...dirs,
        removeWorkDir: async () => undefined
      })
    )

    await vi.advanceTimersByTimeAsync(499)
    expect(fake.killerCalls()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).kind).toBe('timeout')
  })

  it('uses the call timeout when deps give none', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 11)
    const pending = failureOf(
      callClaudeCli(call(undefined, 700), {
        env: TERMINAL_ENV,
        fileExists: (path) => path === NPM_CMD,
        spawn: fake.spawn,
        ...dirs,
        removeWorkDir: async () => undefined
      })
    )

    await vi.advanceTimersByTimeAsync(699)
    expect(fake.killerCalls()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).kind).toBe('timeout')
  })

  it('uses deps.maxOutputBytes as the output cap', async () => {
    const fake = fakeSpawn(({ child }) => child.data('x'.repeat(50)), 3)

    const error = await failureOf(
      callClaudeCli(call(), {
        env: TERMINAL_ENV,
        fileExists: (path) => path === NPM_CMD,
        spawn: fake.spawn,
        maxOutputBytes: 10,
        ...dirs,
        removeWorkDir: async () => undefined
      })
    )

    expect(error.message).toBe('Claude CLI output was too large')
  })

  it('removes the work folder only after the program ended, on success', async () => {
    const order: string[] = []
    const fake = fakeSpawn(({ child }) => {
      order.push('program closes')
      child.closeWith(0)
    })

    await callClaudeCli(call(), {
      env: TERMINAL_ENV,
      fileExists: (path) => path === NPM_CMD,
      spawn: fake.spawn,
      makeWorkDir: async () => 'C:\\work\\ok',
      removeWorkDir: async (dir) => void order.push(`removed ${dir}`)
    })

    expect(order).toEqual(['program closes', 'removed C:\\work\\ok'])
  })

  it('removes the work folder after the tree is gone, on failure: not while the killer is still running', async () => {
    vi.useFakeTimers()
    const fake = fakeSpawn(hanging, 4242, killerHeldOpen)
    const removed: string[] = []
    const pending = failureOf(
      callClaudeCli(call(undefined, 1_000), {
        env: TERMINAL_ENV,
        fileExists: (path) => path === NPM_CMD,
        spawn: fake.spawn,
        makeWorkDir: async () => 'C:\\work\\fail',
        removeWorkDir: async (dir) => void removed.push(dir)
      })
    )

    await vi.advanceTimersByTimeAsync(1_000)
    expect(fake.killerCalls()).toHaveLength(1)
    expect(fake.programCalls()[0].child.killCalls).toBe(0)
    expect(removed).toEqual([])

    fake.killerCalls()[0].child.closeWith(0)

    expect((await pending).kind).toBe('timeout')
    expect(fake.programCalls()[0].child.killCalls).toBe(1)
    expect(removed).toEqual(['C:\\work\\fail'])
  })

  it('ignores a failed removal of the work folder: the outcome stays', async () => {
    const fake = fakeSpawn(({ child }) => {
      child.data('ok\n')
      child.closeWith(0)
    })

    const value = await callClaudeCli(call(), {
      env: TERMINAL_ENV,
      fileExists: (path) => path === NPM_CMD,
      spawn: fake.spawn,
      makeWorkDir: async () => 'C:\\work\\busy',
      removeWorkDir: () => Promise.reject(new Error('EBUSY C:\\work\\busy'))
    })

    expect(value).toBe('closed:ok\n')
  })
})
