import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

export const MIN_SECRET_LENGTH = 8

const REDACTED = '[redacted]'

export interface CredentialSource {
  /** The key stored under a configured name, or null. Any other name is null. */
  get(name: string): string | null
  /** The stored values. Only `redactSecrets` and `scrubSecrets` callers use it. */
  values(): readonly string[]
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/**
 * Takes a snapshot of the configured names only: the environment value when it is not empty, otherwise the
 * value from the dev env text. It never writes to `env` or to the real process environment, so keys do not
 * reach child processes or worker threads.
 */
export function createCredentialSource(input: {
  env: Readonly<Record<string, string | undefined>>
  names: readonly string[]
  devEnvText?: string | null
}): CredentialSource {
  const devValues: Record<string, string | undefined> =
    input.devEnvText === undefined || input.devEnvText === null || input.devEnvText === ''
      ? {}
      : parseEnv(input.devEnvText)
  const stored = new Map<string, string>()
  for (const name of input.names) {
    const value = clean(input.env[name]) ?? clean(devValues[name])
    if (value !== null) stored.set(name, value)
  }
  return {
    get: (name) => stored.get(name) ?? null,
    values: () => [...stored.values()]
  }
}

function readUtf8OrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** A dev convenience: the text of `<appPath>/.env`. A packaged app never reads a file. */
export function readDevEnvText(input: {
  isPackaged: boolean
  appPath: string
  readFile?: (path: string) => string | null
}): string | null {
  if (input.isPackaged) return null
  return (input.readFile ?? readUtf8OrNull)(join(input.appPath, '.env'))
}

/** Replaces every occurrence of each secret that is long enough. Longer secrets go first. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const usable = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length)
  return usable.reduce((result, secret) => result.split(secret).join(REDACTED), text)
}

/** A deep copy with `redactSecrets` applied to every string. The input is not mutated. */
export function scrubSecrets<T>(value: T, secrets: readonly string[]): T {
  return scrub(value, secrets) as T
}

function scrub(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redactSecrets(value, secrets)
  if (Array.isArray(value)) return value.map((item) => scrub(item, secrets))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, scrub(inner, secrets)]))
  }
  return value
}
