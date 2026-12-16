import { describe, expect, it } from 'vitest'
import {
  CLAUDE_PATH_OVERRIDE,
  childEnvironment,
  claudeSearchDirs,
  planLaunch,
  processKillerCommand,
  readEnv,
  resolveClaudeExecutable,
  type EnvLike
} from './claude-cli-executable'

interface FakeDisk {
  fileExists: (absolutePath: string) => boolean
  calls: string[]
}

function fakeDisk(...files: string[]): FakeDisk {
  const known = new Set(files)
  const calls: string[] = []
  return {
    calls,
    fileExists: (absolutePath) => {
      calls.push(absolutePath)
      return known.has(absolutePath)
    }
  }
}

const NPM_CMD = 'C:\\Users\\x\\AppData\\Roaming\\npm\\claude.cmd'
const LOCAL_EXE = 'C:\\Users\\x\\.local\\bin\\claude.exe'
const START_MENU_ENV: EnvLike = {
  APPDATA: 'C:\\Users\\x\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\x'
}

describe('readEnv', () => {
  it('finds a name in any case and treats a blank value as missing', () => {
    expect(readEnv({ Path: 'a' }, 'PATH')).toBe('a')
    expect(readEnv({ PATH: 'a' }, 'Path')).toBe('a')
    expect(readEnv({ PATH: '   ' }, 'PATH')).toBeUndefined()
    expect(readEnv({ PATH: undefined }, 'PATH')).toBeUndefined()
    expect(readEnv({}, 'PATH')).toBeUndefined()
  })

  it('skips a blank spelling and uses the next one', () => {
    expect(readEnv({ PATH: '', Path: 'C:\\bin' }, 'PATH')).toBe('C:\\bin')
  })
})

describe('claudeSearchDirs', () => {
  it('reads Path in any case, drops empty, relative and quoted-relative parts and trims quotes and spaces', () => {
    const env = { Path: ' "C:\\Program Files\\Tools" ;;.;bin;..\\up; C:\\Other ;"D:\\q"' }
    expect(claudeSearchDirs(env)).toEqual(['C:\\Program Files\\Tools', 'C:\\Other', 'D:\\q'])
  })

  it('puts the npm global and the native installer directories after PATH, even without a PATH', () => {
    expect(claudeSearchDirs(START_MENU_ENV)).toEqual(['C:\\Users\\x\\AppData\\Roaming\\npm', 'C:\\Users\\x\\.local\\bin'])
    expect(claudeSearchDirs({ ...START_MENU_ENV, PATH: 'C:\\first' })).toEqual([
      'C:\\first',
      'C:\\Users\\x\\AppData\\Roaming\\npm',
      'C:\\Users\\x\\.local\\bin'
    ])
  })

  it('skips a fallback whose base variable is missing or blank', () => {
    expect(claudeSearchDirs({ APPDATA: '  ', PATH: 'C:\\a' })).toEqual(['C:\\a'])
    expect(claudeSearchDirs({ USERPROFILE: 'C:\\Users\\x' })).toEqual(['C:\\Users\\x\\.local\\bin'])
    expect(claudeSearchDirs({})).toEqual([])
  })

  it('dedupes case-insensitively and keeps the first position', () => {
    const env = {
      PATH: 'C:\\Users\\X\\APPDATA\\ROAMING\\NPM;C:\\a;c:\\A;C:\\Users\\x\\AppData\\Roaming\\npm\\',
      APPDATA: 'C:\\Users\\x\\AppData\\Roaming',
      USERPROFILE: 'C:\\Users\\x'
    }
    // The second npm spelling differs only by case and a trailing backslash, and the fallback repeats it again.
    expect(claudeSearchDirs(env)).toEqual(['C:\\Users\\X\\APPDATA\\ROAMING\\NPM', 'C:\\a', 'C:\\Users\\x\\.local\\bin'])
  })
})

describe('resolveClaudeExecutable', () => {
  it('prefers the override over PATH, for .exe and .cmd, and removes quotes', () => {
    const pathHit = 'C:\\bin\\claude.exe'
    const disk = fakeDisk(pathHit, 'D:\\custom\\claude.exe', 'D:\\custom\\claude.cmd')
    const env = { PATH: 'C:\\bin' }
    expect(resolveClaudeExecutable({ ...env, [CLAUDE_PATH_OVERRIDE]: 'D:\\custom\\claude.exe' }, disk.fileExists)).toBe(
      'D:\\custom\\claude.exe'
    )
    expect(resolveClaudeExecutable({ ...env, [CLAUDE_PATH_OVERRIDE]: 'D:\\custom\\claude.cmd' }, disk.fileExists)).toBe(
      'D:\\custom\\claude.cmd'
    )
    expect(resolveClaudeExecutable({ ...env, checkfy_claude_path: ' "D:\\custom\\CLAUDE.EXE" ' }, fakeDisk('D:\\custom\\CLAUDE.EXE').fileExists)).toBe(
      'D:\\custom\\CLAUDE.EXE'
    )
    expect(resolveClaudeExecutable({ ...env, Checkfy_Claude_Path: 'D:\\custom\\claude.cmd' }, disk.fileExists)).toBe(
      'D:\\custom\\claude.cmd'
    )
  })

  it('ignores an override that is missing, relative, has another extension or is blank, and searches PATH', () => {
    const pathHit = 'C:\\bin\\claude.exe'
    const disk = fakeDisk(pathHit, 'relative\\claude.exe', 'D:\\custom\\claude.ps1', 'D:\\custom\\claude')
    for (const override of [
      'D:\\gone\\claude.exe',
      'relative\\claude.exe',
      '.\\claude.exe',
      'D:\\custom\\claude.ps1',
      'D:\\custom\\claude',
      '   ',
      '""'
    ]) {
      expect(resolveClaudeExecutable({ PATH: 'C:\\bin', [CLAUDE_PATH_OVERRIDE]: override }, disk.fileExists)).toBe(pathHit)
    }
    // Only paths ending in .exe or .cmd are ever probed.
    expect(disk.calls.every((call) => /\.(exe|cmd)$/i.test(call))).toBe(true)
    expect(disk.calls).not.toContain('D:\\custom\\claude.ps1')
    expect(disk.calls).not.toContain('D:\\custom\\claude')
  })

  it('respects PATH order and lets .exe beat .cmd in one directory', () => {
    const disk = fakeDisk('C:\\a\\claude.exe', 'C:\\a\\claude.cmd', 'C:\\b\\claude.exe')
    expect(resolveClaudeExecutable({ PATH: 'C:\\a;C:\\b' }, disk.fileExists)).toBe('C:\\a\\claude.exe')
    expect(resolveClaudeExecutable({ PATH: 'C:\\b;C:\\a' }, disk.fileExists)).toBe('C:\\b\\claude.exe')
  })

  it('lets an earlier directory with only .cmd beat a later directory with .exe', () => {
    const disk = fakeDisk('C:\\a\\claude.cmd', 'C:\\b\\claude.exe')
    expect(resolveClaudeExecutable({ Path: '"C:\\a";C:\\b' }, disk.fileExists)).toBe('C:\\a\\claude.cmd')
  })

  it('handles a PATH entry with spaces and a trailing backslash', () => {
    const disk = fakeDisk('C:\\Program Files\\Claude\\claude.exe')
    expect(resolveClaudeExecutable({ PATH: ';"C:\\Program Files\\Claude\\"' }, disk.fileExists)).toBe(
      'C:\\Program Files\\Claude\\claude.exe'
    )
  })

  it('never searches a relative PATH entry', () => {
    const disk = fakeDisk('.\\claude.exe', 'bin\\claude.exe')
    expect(resolveClaudeExecutable({ PATH: '.;bin' }, disk.fileExists)).toBeNull()
    expect(disk.calls).toEqual([])
  })

  it('finds the npm shim and the native installer when the app has no terminal PATH', () => {
    expect(resolveClaudeExecutable(START_MENU_ENV, fakeDisk(NPM_CMD).fileExists)).toBe(NPM_CMD)
    expect(resolveClaudeExecutable(START_MENU_ENV, fakeDisk(LOCAL_EXE).fileExists)).toBe(LOCAL_EXE)
    expect(resolveClaudeExecutable({ ...START_MENU_ENV, PATH: 'C:\\Windows;C:\\Windows\\System32' }, fakeDisk(NPM_CMD).fileExists)).toBe(NPM_CMD)
  })

  it('puts PATH hits before the fallbacks', () => {
    const disk = fakeDisk('C:\\bin\\claude.cmd', NPM_CMD, LOCAL_EXE)
    expect(resolveClaudeExecutable({ ...START_MENU_ENV, PATH: 'C:\\bin' }, disk.fileExists)).toBe('C:\\bin\\claude.cmd')
    expect(resolveClaudeExecutable(START_MENU_ENV, disk.fileExists)).toBe(NPM_CMD)
  })

  it('returns null with no PATH, no APPDATA and no USERPROFILE', () => {
    const disk = fakeDisk(NPM_CMD, LOCAL_EXE)
    expect(resolveClaudeExecutable({}, disk.fileExists)).toBeNull()
    expect(disk.calls).toEqual([])
  })

  it('returns null for a directory holding only claude and claude.ps1, and never probes them', () => {
    const dir = 'C:\\Users\\x\\AppData\\Roaming\\npm'
    const disk = fakeDisk(`${dir}\\claude`, `${dir}\\claude.ps1`)
    expect(resolveClaudeExecutable({ PATH: dir, ...START_MENU_ENV }, disk.fileExists)).toBeNull()
    expect(disk.calls.length).toBeGreaterThan(0)
    expect(disk.calls.every((call) => /\.(exe|cmd)$/i.test(call))).toBe(true)
  })
})

describe('planLaunch', () => {
  const ENV: EnvLike = {}

  it('starts an .exe directly, in any extension case', () => {
    expect(planLaunch('C:\\Users\\x\\.local\\bin\\claude.exe', ['-p', '--tools', ''], ENV)).toEqual({
      command: 'C:\\Users\\x\\.local\\bin\\claude.exe',
      args: ['-p', '--tools', ''],
      windowsVerbatimArguments: false
    })
    expect(planLaunch('C:\\bin\\CLAUDE.EXE', [], ENV)?.command).toBe('C:\\bin\\CLAUDE.EXE')
  })

  it('does not alias the flags array of an .exe plan', () => {
    const flags = ['-p']
    const plan = planLaunch('C:\\bin\\claude.exe', flags, ENV)
    expect(plan?.args).toEqual(['-p'])
    expect(plan?.args).not.toBe(flags)
  })

  it('starts a .cmd through cmd.exe with one verbatim, quoted command line', () => {
    const plan = planLaunch(NPM_CMD, ['-p', '--tools', ''], { SystemRoot: 'C:\\Windows' })
    expect(plan).toEqual({
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Users\\x\\AppData\\Roaming\\npm\\claude.cmd" -p --tools """'],
      windowsVerbatimArguments: true
    })
  })

  it('quotes a .cmd path with spaces and parentheses and accepts model-name flags', () => {
    const exe = 'C:\\Program Files (x86)\\Claude Code\\claude.CMD'
    const plan = planLaunch(exe, ['-p', '--model', 'claude-opus-5-5', '--tools', '', '--allowed[x]=a.b:c_d'], ENV)
    expect(plan?.args).toEqual([
      '/d',
      '/s',
      '/c',
      '""C:\\Program Files (x86)\\Claude Code\\claude.CMD" -p --model claude-opus-5-5 --tools "" --allowed[x]=a.b:c_d"'
    ])
    expect(plan?.windowsVerbatimArguments).toBe(true)
  })

  it('uses ComSpec when it is an absolute path ending cmd.exe, else SystemRoot, else C:\\Windows', () => {
    expect(planLaunch(NPM_CMD, [], { ComSpec: 'D:\\Win\\System32\\CMD.EXE' })?.command).toBe('D:\\Win\\System32\\CMD.EXE')
    expect(planLaunch(NPM_CMD, [], { comspec: '"D:\\Win\\System32\\cmd.exe"' })?.command).toBe('D:\\Win\\System32\\cmd.exe')
    expect(planLaunch(NPM_CMD, [], { ComSpec: 'cmd.exe', SystemRoot: 'E:\\WinNT' })?.command).toBe('E:\\WinNT\\System32\\cmd.exe')
    expect(planLaunch(NPM_CMD, [], { ComSpec: 'D:\\evil\\powershell.exe', SystemRoot: 'E:\\WinNT' })?.command).toBe(
      'E:\\WinNT\\System32\\cmd.exe'
    )
    expect(planLaunch(NPM_CMD, [], { SystemRoot: 'relative' })?.command).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(planLaunch(NPM_CMD, [], {})?.command).toBe('C:\\Windows\\System32\\cmd.exe')
  })

  it.each(['"', '%', '^', '&', '|', '<', '>', '!', '\n', '\t', '\u0000', '\u001f', '\u007f'])(
    'returns null for an executable path holding %j',
    (bad) => {
      expect(planLaunch(`C:\\a${bad}b\\claude.cmd`, ['-p'], ENV)).toBeNull()
      expect(planLaunch(`C:\\a${bad}b\\claude.exe`, ['-p'], ENV)).toBeNull()
    }
  )

  it('returns null for a path that is not an .exe or .cmd', () => {
    expect(planLaunch('C:\\bin\\claude.ps1', ['-p'], ENV)).toBeNull()
    expect(planLaunch('C:\\bin\\claude', ['-p'], ENV)).toBeNull()
    expect(planLaunch('C:\\bin\\claude.cmd.txt', ['-p'], ENV)).toBeNull()
    expect(planLaunch('', ['-p'], ENV)).toBeNull()
  })

  it('throws for a flag with a space, a quote, an ampersand or any other shell character', () => {
    for (const bad of ['a b', 'a"b', 'a&b', 'a|b', '%X%', 'a^b', 'a;b', 'a\nb', '--x=$y', '--x=`y`', "a'b"]) {
      expect(() => planLaunch(NPM_CMD, ['-p', bad], ENV)).toThrow()
      expect(() => planLaunch('C:\\bin\\claude.exe', ['-p', bad], ENV)).toThrow()
    }
  })
})

describe('processKillerCommand', () => {
  it('is taskkill.exe by an absolute path under SystemRoot, else under C:\\Windows, never the bare name', () => {
    expect(processKillerCommand({ SystemRoot: 'E:\\WinNT' })).toBe('E:\\WinNT\\System32\\taskkill.exe')
    expect(processKillerCommand({ systemroot: '"D:\\Win"' })).toBe('D:\\Win\\System32\\taskkill.exe')
    expect(processKillerCommand({ SystemRoot: 'relative' })).toBe('C:\\Windows\\System32\\taskkill.exe')
    expect(processKillerCommand({})).toBe('C:\\Windows\\System32\\taskkill.exe')
  })
})

describe('childEnvironment', () => {
  it('drops CHECKFY_ names in any case, keeps the rest as given and drops undefined values', () => {
    const env: EnvLike = {
      Path: 'C:\\bin',
      USERPROFILE: 'C:\\Users\\x',
      ANTHROPIC_API_KEY: 'sk-user',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CHECKFY_SEARCH_API_KEY: 'brave',
      checkfy_claude_path: 'D:\\claude.exe',
      Checkfy_Other: 'x',
      EMPTY: '',
      GONE: undefined
    }
    const copy = childEnvironment(env)
    expect(copy).toEqual({
      Path: 'C:\\bin',
      USERPROFILE: 'C:\\Users\\x',
      ANTHROPIC_API_KEY: 'sk-user',
      CLAUDE_CODE_USE_BEDROCK: '1',
      EMPTY: ''
    })
  })

  it('returns a new object and leaves the input untouched', () => {
    const env: Record<string, string | undefined> = { Path: 'C:\\bin', CHECKFY_SEARCH_API_KEY: 'brave', GONE: undefined }
    const before = JSON.stringify(env)
    const copy = childEnvironment(env)
    expect(copy).not.toBe(env)
    copy.Path = 'changed'
    expect(JSON.stringify(env)).toBe(before)
    expect('GONE' in copy).toBe(false)
  })
})
