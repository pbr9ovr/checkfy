// Writes a file so a crash or a failed write never leaves half of it: the bytes go to
// `<path>.tmp`, are flushed to disk, and only then replace the target in one rename.

/** The members of `node:fs/promises` a write uses, so a test can swap them. */
export type AtomicFs = Pick<typeof import('node:fs/promises'), 'open' | 'rename' | 'rm'>

/** The waits before each retry of a refused rename. */
export const RENAME_RETRY_DELAYS_MS = [50, 100, 200] as const

/** Windows refuses a replace while another program, such as an antivirus scanner, holds the file. */
const RETRYABLE_RENAME_CODES: readonly string[] = ['EPERM', 'EBUSY', 'EACCES']

/** The system error code of a failed file call (`'ENOENT'`, `'EBUSY'`, ...), if it has one. */
export function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function writeAndClose(fs: AtomicFs, tmp: string, data: string | Uint8Array): Promise<void> {
  const handle = await fs.open(tmp, 'w')
  let first: { readonly error: unknown } | undefined
  try {
    await handle.writeFile(data)
    await handle.sync()
  } catch (error) {
    first = { error }
  } finally {
    try {
      await handle.close()
    } catch (error) {
      first ??= { error }
    }
  }
  if (first !== undefined) throw first.error
}

/** Renames `from` to `to`, retrying while Windows refuses it because another program holds a file. */
export async function renameWithRetry(
  fs: AtomicFs,
  from: string,
  to: string,
  wait: (ms: number) => Promise<void> = waitMs
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to)
      return
    } catch (error) {
      const code = errorCode(error)
      const delay = RENAME_RETRY_DELAYS_MS[attempt]
      if (delay === undefined || code === undefined || !RETRYABLE_RENAME_CODES.includes(code)) {
        throw error
      }
      await wait(delay)
    }
  }
}

/**
 * Replaces `path` with `data`. On any failure the `.tmp` file is removed (that error is
 * swallowed), the target is left as it was, and the first error is thrown.
 */
export async function writeFileAtomic(
  fs: AtomicFs,
  path: string,
  data: string | Uint8Array,
  wait: (ms: number) => Promise<void> = waitMs
): Promise<void> {
  const tmp = `${path}.tmp`
  try {
    await writeAndClose(fs, tmp, data)
    await renameWithRetry(fs, tmp, path, wait)
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}
