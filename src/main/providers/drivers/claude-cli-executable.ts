import { win32 } from 'node:path'

// Finding the `claude` program and planning how to start it. Everything here is pure: the environment and the
// file check come in as arguments, so a test can stand in for a Start Menu launch whose PATH is not a terminal's.
// The app is Windows only, so paths are always built with the win32 flavour, whatever machine runs the tests.

export type EnvLike = Readonly<Record<string, string | undefined>>

/** The name of the optional override variable. */
export const CLAUDE_PATH_OVERRIDE = 'CHECKFY_CLAUDE_PATH'

/** Only these two can be started: the npm global folder also holds `claude` (a sh script) and `claude.ps1`. */
const EXECUTABLE_NAMES = ['claude.exe', 'claude.cmd'] as const
const STARTABLE_EXTENSION = /\.(?:exe|cmd)$/i
const CMD_EXTENSION = /\.cmd$/i
const CMD_EXE_NAME = /[\\/]cmd\.exe$/i

// A drive letter or a UNC share. A rooted path without a drive (`\tools`) or a bare `C:tools` depends on the
// folder the app happens to be in, just like `.` does.
const ABSOLUTE_WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/

// cmd.exe metacharacters that cannot be quoted safely inside a command line, and control characters.
const UNQUOTABLE_PATH_CHARACTER = /["%^&|<>!\u0000-\u001f\u007f]/
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/

const SAFE_FLAG = /^[A-Za-z0-9._:=[\]-]+$/

const DEFAULT_SYSTEM_ROOT = 'C:\\Windows'

/** Case-insensitive lookup: Windows says `Path`, a copied object may say `PATH`. A blank value is `undefined`. */
export function readEnv(env: EnvLike, name: string): string | undefined {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() !== wanted) continue
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/** Trims, then removes one pair of surrounding double quotes. */
function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1)
  return trimmed
}

function isAbsoluteWindowsPath(value: string): boolean {
  return ABSOLUTE_WINDOWS_PATH.test(value)
}

/** The same folder written in another case or with a trailing backslash gets the same key. */
function directoryKey(directory: string): string {
  return win32.normalize(directory).replace(/\\+$/, '').toLowerCase()
}

function readAbsoluteDirectory(env: EnvLike, name: string): string | undefined {
  const raw = readEnv(env, name)
  if (raw === undefined) return undefined
  const value = unquote(raw)
  return isAbsoluteWindowsPath(value) ? value : undefined
}

/** The directories searched, in order, without duplicates (compared case-insensitively). */
export function claudeSearchDirs(env: EnvLike): string[] {
  const candidates: string[] = []

  for (const part of (readEnv(env, 'PATH') ?? '').split(';')) {
    const entry = unquote(part)
    // A relative entry such as `.` would pick a program out of whatever folder the app is in.
    if (entry !== '' && isAbsoluteWindowsPath(entry)) candidates.push(entry)
  }

  // A packaged app started from the Start Menu may not have the PATH of a terminal, so the two places the
  // installers use are searched even when PATH is missing or empty.
  const appData = readAbsoluteDirectory(env, 'APPDATA')
  if (appData !== undefined) candidates.push(win32.join(appData, 'npm'))
  const userProfile = readAbsoluteDirectory(env, 'USERPROFILE')
  if (userProfile !== undefined) candidates.push(win32.join(userProfile, '.local', 'bin'))

  const seen = new Set<string>()
  const directories: string[] = []
  for (const directory of candidates) {
    const key = directoryKey(directory)
    if (seen.has(key)) continue
    seen.add(key)
    directories.push(directory)
  }
  return directories
}

/** The override, when it names an absolute `.exe` or `.cmd` that exists. Anything else is ignored. */
function overrideExecutable(env: EnvLike, fileExists: (absolutePath: string) => boolean): string | null {
  const raw = readEnv(env, CLAUDE_PATH_OVERRIDE)
  if (raw === undefined) return null
  const value = unquote(raw)
  if (!isAbsoluteWindowsPath(value) || !STARTABLE_EXTENSION.test(value)) return null
  const path = win32.normalize(value)
  return fileExists(path) ? path : null
}

/**
 * Absolute path of `claude.exe` or `claude.cmd`, or null. A stale override never stops a working install being
 * found. `fileExists` is only ever called with a path ending `.exe` or `.cmd`.
 */
export function resolveClaudeExecutable(env: EnvLike, fileExists: (absolutePath: string) => boolean): string | null {
  const override = overrideExecutable(env, fileExists)
  if (override !== null) return override

  for (const directory of claudeSearchDirs(env)) {
    for (const name of EXECUTABLE_NAMES) {
      const candidate = win32.join(directory, name)
      if (fileExists(candidate)) return candidate
    }
  }
  return null
}

export interface LaunchPlan {
  command: string
  args: string[]
  windowsVerbatimArguments: boolean
}

function checkFlags(flags: readonly string[]): void {
  for (const flag of flags) {
    // The flags are constants or a validated model name. A flag outside this set is a bug, not user input.
    if (flag !== '' && !SAFE_FLAG.test(flag)) throw new Error('Unsafe command line flag')
  }
}

/** The command interpreter: `ComSpec` when it is an absolute path to `cmd.exe`, else System32 under SystemRoot. */
function commandInterpreter(env: EnvLike): string {
  const comSpec = readEnv(env, 'ComSpec')
  if (comSpec !== undefined) {
    const value = unquote(comSpec)
    if (isAbsoluteWindowsPath(value) && CMD_EXE_NAME.test(value) && !CONTROL_CHARACTER.test(value)) return value
  }
  const systemRoot = readAbsoluteDirectory(env, 'SystemRoot') ?? DEFAULT_SYSTEM_ROOT
  return win32.join(systemRoot, 'System32', 'cmd.exe')
}

/** `taskkill.exe` by its absolute path under SystemRoot, so the lookup never goes through the current folder. */
export function processKillerCommand(env: EnvLike): string {
  const systemRoot = readAbsoluteDirectory(env, 'SystemRoot') ?? DEFAULT_SYSTEM_ROOT
  return win32.join(systemRoot, 'System32', 'taskkill.exe')
}

/**
 * How to start `executable` with the fixed `flags`, or null when the path cannot be started safely: not an
 * absolute `.exe` or `.cmd`, or holding a character that cmd.exe would read as syntax. Throws only for an unsafe
 * flag, which is a programmer error.
 *
 * Node refuses to start a `.cmd` without a shell (it throws EINVAL), and a shell string with user text is not an
 * option. So a `.cmd` is started through `cmd.exe` with one verbatim command line made of the quoted path and the
 * fixed flags; with `/s`, cmd strips the first and last quote.
 */
export function planLaunch(executable: string, flags: readonly string[], env: EnvLike): LaunchPlan | null {
  checkFlags(flags)

  if (!STARTABLE_EXTENSION.test(executable) || !isAbsoluteWindowsPath(executable)) return null
  if (UNQUOTABLE_PATH_CHARACTER.test(executable)) return null

  if (!CMD_EXTENSION.test(executable)) {
    return { command: executable, args: [...flags], windowsVerbatimArguments: false }
  }

  const quotedFlags = flags.map((flag) => (flag === '' ? '""' : flag))
  const commandLine = ['"' + executable + '"', ...quotedFlags].join(' ')
  return {
    command: commandInterpreter(env),
    args: ['/d', '/s', '/c', '"' + commandLine + '"'],
    windowsVerbatimArguments: true
  }
}

/**
 * The environment the child gets: every string entry of `env` except names starting with CHECKFY_ (any case),
 * which removes the search key and the override. The user's own `ANTHROPIC_*` and `CLAUDE_*` settings stay.
 */
export function childEnvironment(env: EnvLike): Record<string, string> {
  const child: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string' || name.toUpperCase().startsWith('CHECKFY_')) continue
    child[name] = value
  }
  return child
}
