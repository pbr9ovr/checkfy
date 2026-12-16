import { execFile as nodeExecFile } from 'node:child_process'
import { release as osRelease } from 'node:os'

// Windows' option "Use the Print screen key to open screen capture". While it is
// on, RegisterHotKey for Print Screen (and so Electron's register('PrintScreen'))
// still succeeds, but every press opens the Snipping Tool instead of CHECKFY.
// Windows 11 turned it on by default (KB5028185, July 2023), so a missing value
// counts as on there.

export type SnippingKeySetting = 'on' | 'off' | 'unknown'

/** The first Windows 11 build. */
const WINDOWS_11_FIRST_BUILD = 22000

const VALUE_NAME = 'PrintScreenKeyForSnippingEnabled'
const VALUE_PATTERN = /PrintScreenKeyForSnippingEnabled\s+REG_DWORD\s+0x([0-9a-f]+)/i
const QUERY_TIMEOUT_MS = 3000

/** The build number is the third dot part of `os.release()`: '10.0.22631' gives 22631. */
export function windowsBuildFromRelease(release: string): number | null {
  const part = release.split('.')[2]
  if (part === undefined || !/^\d+$/.test(part)) return null
  return Number(part)
}

export function parseSnippingKeySetting(
  query: { exitCode: number | null; stdout: string },
  windowsBuild: number | null
): SnippingKeySetting {
  const match = VALUE_PATTERN.exec(query.stdout)
  if (match) return parseInt(match[1], 16) !== 0 ? 'on' : 'off'

  // reg.exe exits 1 when the value does not exist.
  if (query.exitCode === 1) {
    if (windowsBuild === null) return 'unknown'
    return windowsBuild >= WINDOWS_11_FIRST_BUILD ? 'on' : 'off'
  }
  return 'unknown'
}

export type ExecFileLike = (
  file: string,
  args: string[],
  options: { windowsHide: true; timeout: number }
) => Promise<{ exitCode: number | null; stdout: string }>

/**
 * Resolves for every outcome. A non-zero exit keeps its numeric code; a spawn
 * error (a string code such as 'ENOENT') or a killed process (a timeout) has
 * a null `exitCode`.
 */
const defaultExecFile: ExecFileLike = (file, args, options) =>
  new Promise((resolve) => {
    nodeExecFile(file, args, options, (error, stdout) => {
      if (error === null) {
        resolve({ exitCode: 0, stdout })
        return
      }
      const code: unknown = error.code
      const exitCode = typeof code === 'number' && error.killed !== true ? code : null
      resolve({ exitCode, stdout: typeof stdout === 'string' ? stdout : '' })
    })
  })

export async function readSnippingKeySetting(
  deps: { execFile?: ExecFileLike; release?: string } = {}
): Promise<SnippingKeySetting> {
  const execFile = deps.execFile ?? defaultExecFile
  const release = deps.release ?? osRelease()
  try {
    const query = await execFile(
      'reg.exe',
      ['query', 'HKCU\\Control Panel\\Keyboard', '/v', VALUE_NAME],
      { windowsHide: true, timeout: QUERY_TIMEOUT_MS }
    )
    return parseSnippingKeySetting(query, windowsBuildFromRelease(release))
  } catch {
    return 'unknown'
  }
}
