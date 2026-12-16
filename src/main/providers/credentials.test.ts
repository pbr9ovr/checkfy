import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  MIN_SECRET_LENGTH,
  createCredentialSource,
  readDevEnvText,
  redactSecrets,
  scrubSecrets
} from './credentials'

const NAMES = ['CHECKFY_SEARCH_API_KEY', 'CHECKFY_DEFAULT_MODEL_API_KEY'] as const

describe('createCredentialSource', () => {
  it('reads a listed name from env, trimmed', () => {
    const source = createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: '  search-secret-1  ' }, names: NAMES })

    expect(source.get('CHECKFY_SEARCH_API_KEY')).toBe('search-secret-1')
    expect(source.get('CHECKFY_DEFAULT_MODEL_API_KEY')).toBeNull()
  })

  it('returns null for an unlisted name even when it is set in env', () => {
    const source = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: 'search-secret-1', PATH: '/usr/bin', HOME: '/home/x' },
      names: NAMES,
      devEnvText: 'OTHER_VAR=from-dev-file'
    })

    expect(source.get('PATH')).toBeNull()
    expect(source.get('HOME')).toBeNull()
    expect(source.get('OTHER_VAR')).toBeNull()
    expect(source.values()).toEqual(['search-secret-1'])
  })

  it('returns null for an empty or whitespace value', () => {
    const source = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: '', CHECKFY_DEFAULT_MODEL_API_KEY: '   \t ' },
      names: NAMES
    })

    expect(source.get('CHECKFY_SEARCH_API_KEY')).toBeNull()
    expect(source.get('CHECKFY_DEFAULT_MODEL_API_KEY')).toBeNull()
    expect(source.values()).toEqual([])
  })

  it('lets env win over the dev env text, and lets the text fill missing names', () => {
    const devEnvText = [
      '# comment',
      'CHECKFY_SEARCH_API_KEY=from-file-search',
      'CHECKFY_DEFAULT_MODEL_API_KEY="from-file-model"',
      ''
    ].join('\n')

    const source = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: 'from-env-search' },
      names: NAMES,
      devEnvText
    })

    expect(source.get('CHECKFY_SEARCH_API_KEY')).toBe('from-env-search')
    expect(source.get('CHECKFY_DEFAULT_MODEL_API_KEY')).toBe('from-file-model')

    const blankEnv = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: '  ' },
      names: NAMES,
      devEnvText
    })
    expect(blankEnv.get('CHECKFY_SEARCH_API_KEY')).toBe('from-file-search')
  })

  it('treats an empty dev env value as missing and tolerates null or empty text', () => {
    const empty = createCredentialSource({
      env: {},
      names: NAMES,
      devEnvText: 'CHECKFY_SEARCH_API_KEY=\nCHECKFY_DEFAULT_MODEL_API_KEY=   \n'
    })
    expect(empty.values()).toEqual([])

    for (const devEnvText of [null, undefined, '']) {
      const source = createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: 'a-secret-value' }, names: NAMES, devEnvText })
      expect(source.get('CHECKFY_SEARCH_API_KEY')).toBe('a-secret-value')
    }
  })

  it('never writes to the env object', () => {
    const env = Object.freeze({ CHECKFY_SEARCH_API_KEY: 'search-secret-1' })

    expect(() =>
      createCredentialSource({ env, names: NAMES, devEnvText: 'CHECKFY_DEFAULT_MODEL_API_KEY=model-secret-1' })
    ).not.toThrow()
    expect(Object.keys(env)).toEqual(['CHECKFY_SEARCH_API_KEY'])
  })

  it('does not touch the real process environment', () => {
    const before = Object.keys(process.env).sort()

    createCredentialSource({ env: {}, names: NAMES, devEnvText: 'CHECKFY_DEFAULT_MODEL_API_KEY=model-secret-1' })

    expect(Object.keys(process.env).sort()).toEqual(before)
    expect(process.env.CHECKFY_DEFAULT_MODEL_API_KEY).toBeUndefined()
  })

  it('takes a snapshot: later changes to env are not seen', () => {
    const env: Record<string, string | undefined> = { CHECKFY_SEARCH_API_KEY: 'first-secret-1' }
    const source = createCredentialSource({ env, names: NAMES })

    env.CHECKFY_SEARCH_API_KEY = 'second-secret-2'

    expect(source.get('CHECKFY_SEARCH_API_KEY')).toBe('first-secret-1')
  })

  it('lists the stored values', () => {
    const source = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: 'search-secret-1' },
      names: NAMES,
      devEnvText: 'CHECKFY_DEFAULT_MODEL_API_KEY=model-secret-1'
    })

    expect([...source.values()].sort()).toEqual(['model-secret-1', 'search-secret-1'])
  })
})

describe('readDevEnvText', () => {
  it('is null when packaged and never reads a file', () => {
    const readFile = vi.fn(() => 'CHECKFY_SEARCH_API_KEY=x')

    expect(readDevEnvText({ isPackaged: true, appPath: 'C:/app', readFile })).toBeNull()
    expect(readFile).not.toHaveBeenCalled()
  })

  it('reads <appPath>/.env otherwise, and is null for a missing file', () => {
    const appPath = join('C:', 'dev', 'checkfy')
    const readFile = vi.fn((_path: string): string | null => 'CHECKFY_SEARCH_API_KEY=from-file')

    expect(readDevEnvText({ isPackaged: false, appPath, readFile })).toBe('CHECKFY_SEARCH_API_KEY=from-file')
    expect(readFile).toHaveBeenCalledTimes(1)
    expect(readFile).toHaveBeenCalledWith(join(appPath, '.env'))

    expect(readDevEnvText({ isPackaged: false, appPath, readFile: () => null })).toBeNull()
  })

  it('returns null from the default reader when the file is missing', () => {
    expect(readDevEnvText({ isPackaged: false, appPath: join('no', 'such', 'folder', 'for', 'checkfy') })).toBeNull()
  })
})

describe('redactSecrets', () => {
  it('replaces every occurrence and skips values shorter than MIN_SECRET_LENGTH', () => {
    const secret = 'abcd-1234-efgh'
    const short = 'x'.repeat(MIN_SECRET_LENGTH - 1)

    expect(MIN_SECRET_LENGTH).toBe(8)
    expect(redactSecrets(`a ${secret} b ${secret}`, [secret])).toBe('a [redacted] b [redacted]')
    expect(redactSecrets(`keep ${short} here`, [short])).toBe(`keep ${short} here`)
    expect(redactSecrets(`x ${'x'.repeat(MIN_SECRET_LENGTH)}`, ['x'.repeat(MIN_SECRET_LENGTH)])).toBe('x [redacted]')
    expect(redactSecrets('no secrets here', [secret])).toBe('no secrets here')
    expect(redactSecrets('anything', [])).toBe('anything')
  })

  it('removes a secret that contains another one completely', () => {
    const inner = 'inner-secret'
    const outer = `${inner}-and-more`

    expect(redactSecrets(`value=${outer}`, [inner, outer])).toBe('value=[redacted]')
    expect(redactSecrets(`value=${outer}`, [outer, inner])).toBe('value=[redacted]')
  })

  it('treats a secret as plain text, not a pattern', () => {
    const secret = 'a.b*c+d?'

    expect(secret.length).toBe(MIN_SECRET_LENGTH)
    expect(redactSecrets(`aXbbbc+d? ${secret}`, [secret])).toBe('aXbbbc+d? [redacted]')
  })
})

describe('scrubSecrets', () => {
  it('walks nested objects and arrays and does not mutate the input', () => {
    const secret = 'abcd-1234-efgh'
    const input = {
      title: `see ${secret}`,
      count: 3,
      ok: true,
      none: null,
      nested: { list: [`a ${secret}`, 7, { deep: `${secret}!` }], flag: false },
      items: [[secret], []]
    }
    const snapshot = structuredClone(input)

    const out = scrubSecrets(input, [secret])

    expect(out).toEqual({
      title: 'see [redacted]',
      count: 3,
      ok: true,
      none: null,
      nested: { list: ['a [redacted]', 7, { deep: '[redacted]!' }], flag: false },
      items: [['[redacted]'], []]
    })
    expect(input).toEqual(snapshot)
    expect(out).not.toBe(input)
    expect(out.nested).not.toBe(input.nested)
  })

  it('passes primitives through and redacts a bare string', () => {
    const secret = 'abcd-1234-efgh'

    expect(scrubSecrets(`token ${secret}`, [secret])).toBe('token [redacted]')
    expect(scrubSecrets(5, [secret])).toBe(5)
    expect(scrubSecrets(null, [secret])).toBeNull()
    expect(scrubSecrets(undefined, [secret])).toBeUndefined()
  })
})
