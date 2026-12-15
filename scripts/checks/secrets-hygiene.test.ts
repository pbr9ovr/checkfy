import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from './source-files'

const GIT_MISSING = 'git is required for the secrets hygiene check'

const KEY_FILE_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.keystore', '.secret']
const ENV_EXAMPLE = '.env.example'

type GitFailure = Error & { code?: string; status?: number | null }

function asGitFailure(error: unknown): GitFailure {
  if (error instanceof Error) return error
  throw error
}

function git(args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    if (asGitFailure(error).code === 'ENOENT') throw new Error(GIT_MISSING)
    throw error
  }
}

/** Exit 0 is ignored, exit 1 is not ignored, anything else is a real failure. */
function isIgnored(path: string): boolean {
  try {
    git(['check-ignore', '--no-index', '-q', path])
    return true
  } catch (error) {
    if (asGitFailure(error).status === 1) return false
    throw error
  }
}

function trackedFiles(): string[] {
  return git(['ls-files', '-z']).split('\0').filter((path) => path !== '')
}

/** True for a path that holds an env or key file, matched on the file name. The env example is allowed. */
function isSecretFile(path: string): boolean {
  const segments = path.split('/')
  const name = segments[segments.length - 1]
  if (name === ENV_EXAMPLE) return false
  if (name === '.env' || name.startsWith('.env.')) return true
  if (KEY_FILE_EXTENSIONS.some((extension) => name.endsWith(extension))) return true
  if (/^credentials.*\.json$/.test(name)) return true
  return segments.slice(0, -1).includes('secrets')
}

describe('secrets hygiene', () => {
  it('env and key files are ignored', () => {
    const paths = [
      '.env',
      '.env.local',
      '.env.production',
      'config/.env',
      'api.key',
      'certs/sign.pfx',
      'certs/sign.p12',
      'server.pem',
      'credentials.json',
      'secrets/provider.txt',
      'token.secret'
    ]
    const notIgnored = paths.filter((path) => !isIgnored(path))
    expect(notIgnored).toEqual([])
  })

  it('the env example and source stay tracked', () => {
    expect(isIgnored(ENV_EXAMPLE)).toBe(false)
    expect(isIgnored('src/main/index.ts')).toBe(false)
  })

  it('no env or key file is tracked', () => {
    const tracked = trackedFiles()
    expect(tracked).toContain('.gitignore')
    expect(tracked.filter(isSecretFile)).toEqual([])
  })

  it('the secret-file matcher flags what it must and spares the env example', () => {
    const flagged = ['.env', 'config/.env.local', 'a/b/server.pem', 'x.keystore', 'credentials-prod.json', 'secrets/a.txt', 'a/secrets/b/c.txt']
    const spared = [ENV_EXAMPLE, 'config/.env.example', 'src/main/index.ts', 'credentials.ts', 'secretsview.ts']
    expect(flagged.filter((path) => !isSecretFile(path))).toEqual([])
    expect(spared.filter(isSecretFile)).toEqual([])
  })
})
