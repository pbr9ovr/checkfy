import * as fsPromises from 'node:fs/promises'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RENAME_RETRY_DELAYS_MS, writeFileAtomic, type AtomicFs } from './atomic-file'

let dir: string
let target: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'checkfy-atomic-'))
  target = join(dir, 'index.json')
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function codeError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`failed: ${code}`), { code })
}

/** A fake file system that records every call in order. */
function recordingFs(options: { renameFailures?: Error[]; rmFails?: boolean } = {}) {
  const calls: string[] = []
  const failures = [...(options.renameFailures ?? [])]
  const fs = {
    open: vi.fn((path: string, flags: string) => {
      calls.push(`open ${path} ${flags}`)
      return Promise.resolve({
        writeFile: () => {
          calls.push('writeFile')
          return Promise.resolve()
        },
        sync: () => {
          calls.push('sync')
          return Promise.resolve()
        },
        close: () => {
          calls.push('close')
          return Promise.resolve()
        }
      })
    }),
    rename: vi.fn((from: string, to: string) => {
      calls.push(`rename ${from} ${to}`)
      const failure = failures.shift()
      return failure ? Promise.reject(failure) : Promise.resolve()
    }),
    rm: vi.fn((path: string) => {
      calls.push(`rm ${path}`)
      return options.rmFails ? Promise.reject(codeError('EBUSY')) : Promise.resolve()
    })
  }
  return { fs: fs as unknown as AtomicFs, calls, rename: fs.rename, rm: fs.rm }
}

describe('writeFileAtomic', () => {
  it('writes to .tmp, syncs, closes, then renames over the target', async () => {
    const { fs, calls } = recordingFs()

    await writeFileAtomic(fs, '/data/index.json', 'text')

    expect(calls).toEqual([
      'open /data/index.json.tmp w',
      'writeFile',
      'sync',
      'close',
      'rename /data/index.json.tmp /data/index.json'
    ])
  })

  it('replaces an existing file and leaves no .tmp', async () => {
    writeFileSync(target, 'old', 'utf8')

    await writeFileAtomic(fsPromises, target, 'new')
    expect(readFileSync(target, 'utf8')).toBe('new')

    await writeFileAtomic(fsPromises, target, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    expect([...readFileSync(target)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(readdirSync(dir)).toEqual(['index.json'])
  })

  it('retries after 50, 100 and 200 ms', () => {
    expect(RENAME_RETRY_DELAYS_MS).toEqual([50, 100, 200])
  })

  it.each(['EPERM', 'EBUSY', 'EACCES'])(
    'a %s rename is retried after 50, 100 and 200 ms, then succeeds',
    async (code) => {
      const failure = codeError(code)
      const { fs, rename, rm } = recordingFs({ renameFailures: [failure, failure, failure] })
      const wait = vi.fn(() => Promise.resolve())

      await writeFileAtomic(fs, '/data/index.json', 'text', wait)

      expect(wait.mock.calls).toEqual([[50], [100], [200]])
      expect(rename).toHaveBeenCalledTimes(4)
      expect(rm).not.toHaveBeenCalled()
    }
  )

  it('waits with a timer when no wait function is given', async () => {
    vi.useFakeTimers()
    const { fs, rename } = recordingFs({ renameFailures: [codeError('EBUSY')] })

    const done = writeFileAtomic(fs, '/data/index.json', 'text')
    await vi.advanceTimersByTimeAsync(49)
    expect(rename).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await done

    expect(rename).toHaveBeenCalledTimes(2)
  })

  it('a rename that keeps failing removes the .tmp and rejects with the rename error', async () => {
    const failure = codeError('EPERM')
    const { fs, calls, rename } = recordingFs({
      renameFailures: [failure, failure, failure, failure]
    })
    const wait = vi.fn(() => Promise.resolve())

    await expect(writeFileAtomic(fs, '/data/index.json', 'text', wait)).rejects.toBe(failure)

    expect(rename).toHaveBeenCalledTimes(4)
    expect(wait).toHaveBeenCalledTimes(3)
    expect(calls.at(-1)).toBe('rm /data/index.json.tmp')
  })

  it('does not retry an error that is not a busy file', async () => {
    const failure = codeError('ENOSPC')
    const { fs, rename } = recordingFs({ renameFailures: [failure] })
    const wait = vi.fn(() => Promise.resolve())

    await expect(writeFileAtomic(fs, '/data/index.json', 'text', wait)).rejects.toBe(failure)

    expect(rename).toHaveBeenCalledTimes(1)
    expect(wait).not.toHaveBeenCalled()
  })

  it('rejects with the first error when removing the .tmp fails too', async () => {
    const failure = codeError('ENOSPC')
    const { fs } = recordingFs({ renameFailures: [failure], rmFails: true })

    await expect(writeFileAtomic(fs, '/data/index.json', 'text')).rejects.toBe(failure)
  })

  it('a failed write closes the handle, removes the .tmp and rejects; the target is untouched', async () => {
    writeFileSync(target, 'old', 'utf8')
    const failure = codeError('ENOSPC')
    let closed = 0
    const fs = {
      ...fsPromises,
      open: async (path: string, flags: string) => {
        const handle = await fsPromises.open(path, flags)
        return {
          writeFile: () => Promise.reject(failure),
          sync: () => Promise.resolve(),
          close: () => {
            closed += 1
            return handle.close()
          }
        }
      }
    } as unknown as AtomicFs

    await expect(writeFileAtomic(fs, target, 'new')).rejects.toBe(failure)

    expect(closed).toBe(1)
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(existsSync(`${target}.tmp`)).toBe(false)
  })

  it('a failed open rejects and still asks to remove the .tmp', async () => {
    const failure = codeError('ENOENT')
    const { fs, rm } = recordingFs()
    vi.mocked(fs.open).mockRejectedValueOnce(failure)

    await expect(writeFileAtomic(fs, '/data/index.json', 'text')).rejects.toBe(failure)

    expect(rm).toHaveBeenCalledWith('/data/index.json.tmp', { force: true })
  })
})
