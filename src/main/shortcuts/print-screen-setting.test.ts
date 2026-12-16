import { beforeEach, describe, expect, it, vi } from 'vitest'

type ExecCallback = (error: unknown, stdout: string, stderr: string) => void

const child = vi.hoisted(() => ({
  execFile: vi.fn<(file: string, args: string[], options: object, callback: ExecCallback) => void>()
}))

vi.mock('node:child_process', () => ({ execFile: child.execFile }))

import {
  parseSnippingKeySetting,
  readSnippingKeySetting,
  windowsBuildFromRelease,
  type ExecFileLike
} from './print-screen-setting'

function regOutput(value: string): string {
  return [
    '',
    'HKEY_CURRENT_USER\\Control Panel\\Keyboard',
    `    PrintScreenKeyForSnippingEnabled    REG_DWORD    ${value}`,
    ''
  ].join('\r\n')
}

const MISSING_VALUE_STDOUT = ''

describe('parseSnippingKeySetting', () => {
  it('REG_DWORD 0x1 is on', () => {
    expect(parseSnippingKeySetting({ exitCode: 0, stdout: regOutput('0x1') }, 19045)).toBe('on')
  })

  it('REG_DWORD 0x0 is off', () => {
    expect(parseSnippingKeySetting({ exitCode: 0, stdout: regOutput('0x0') }, 22631)).toBe('off')
  })

  it('missing value on build 22631 is on', () => {
    expect(parseSnippingKeySetting({ exitCode: 1, stdout: MISSING_VALUE_STDOUT }, 22631)).toBe('on')
  })

  it('missing value on build 19045 is off', () => {
    expect(parseSnippingKeySetting({ exitCode: 1, stdout: MISSING_VALUE_STDOUT }, 19045)).toBe(
      'off'
    )
  })

  it('missing value with an unknown build is unknown', () => {
    expect(parseSnippingKeySetting({ exitCode: 1, stdout: MISSING_VALUE_STDOUT }, null)).toBe(
      'unknown'
    )
  })

  it('a missing value counts from build 22000, the first Windows 11 build', () => {
    expect(parseSnippingKeySetting({ exitCode: 1, stdout: '' }, 22000)).toBe('on')
    expect(parseSnippingKeySetting({ exitCode: 1, stdout: '' }, 21999)).toBe('off')
  })

  it('spawn error or timeout is unknown', () => {
    expect(parseSnippingKeySetting({ exitCode: null, stdout: '' }, 22631)).toBe('unknown')
    expect(parseSnippingKeySetting({ exitCode: 2, stdout: '' }, 22631)).toBe('unknown')
  })

  it('an exit code of 0 without a matching value is unknown', () => {
    expect(parseSnippingKeySetting({ exitCode: 0, stdout: 'something else' }, 22631)).toBe(
      'unknown'
    )
  })
})

describe('windowsBuildFromRelease', () => {
  it('parses 10.0.22631 and rejects garbage', () => {
    expect(windowsBuildFromRelease('10.0.22631')).toBe(22631)
    expect(windowsBuildFromRelease('10.0.19045')).toBe(19045)
    expect(windowsBuildFromRelease('10.0')).toBeNull()
    expect(windowsBuildFromRelease('10.0.abc')).toBeNull()
    expect(windowsBuildFromRelease('10.0.22631x')).toBeNull()
    expect(windowsBuildFromRelease('')).toBeNull()
  })
})

describe('readSnippingKeySetting', () => {
  it('runs reg.exe with the exact query arguments, windowsHide and a 3 s timeout', async () => {
    const execFile = vi.fn<ExecFileLike>(async () => ({ exitCode: 0, stdout: regOutput('0x1') }))

    const setting = await readSnippingKeySetting({ execFile, release: '10.0.22631' })

    expect(setting).toBe('on')
    expect(execFile).toHaveBeenCalledTimes(1)
    expect(execFile).toHaveBeenCalledWith(
      'reg.exe',
      ['query', 'HKCU\\Control Panel\\Keyboard', '/v', 'PrintScreenKeyForSnippingEnabled'],
      { windowsHide: true, timeout: 3000 }
    )
  })

  it('uses the release to read a missing value', async () => {
    const execFile: ExecFileLike = async () => ({ exitCode: 1, stdout: '' })

    expect(await readSnippingKeySetting({ execFile, release: '10.0.22631' })).toBe('on')
    expect(await readSnippingKeySetting({ execFile, release: '10.0.19045' })).toBe('off')
    expect(await readSnippingKeySetting({ execFile, release: 'garbage' })).toBe('unknown')
  })

  it('a spawn error or timeout is unknown', async () => {
    const execFile: ExecFileLike = async () => ({ exitCode: null, stdout: '' })

    expect(await readSnippingKeySetting({ execFile, release: '10.0.22631' })).toBe('unknown')
  })

  it('a rejecting execFile is unknown', async () => {
    const execFile: ExecFileLike = async () => {
      throw new Error('spawn reg.exe ENOENT')
    }

    expect(await readSnippingKeySetting({ execFile, release: '10.0.22631' })).toBe('unknown')
  })
})

describe('readSnippingKeySetting with the default execFile', () => {
  beforeEach(() => {
    child.execFile.mockReset()
  })

  function runReg(error: unknown, stdout: string): void {
    child.execFile.mockImplementation((_file, _args, _options, callback) => {
      callback(error, stdout, '')
    })
  }

  it('passes the command through node:child_process and reads its stdout', async () => {
    runReg(null, regOutput('0x0'))

    expect(await readSnippingKeySetting({ release: '10.0.22631' })).toBe('off')
    expect(child.execFile).toHaveBeenCalledWith(
      'reg.exe',
      ['query', 'HKCU\\Control Panel\\Keyboard', '/v', 'PrintScreenKeyForSnippingEnabled'],
      { windowsHide: true, timeout: 3000 },
      expect.any(Function)
    )
  })

  it('resolves a non-zero exit instead of rejecting, keeping the numeric code', async () => {
    runReg(Object.assign(new Error('exit 1'), { code: 1 }), '')

    expect(await readSnippingKeySetting({ release: '10.0.22631' })).toBe('on')
  })

  it('treats a non-numeric code or a killed process as a spawn error or timeout', async () => {
    runReg(Object.assign(new Error('spawn reg.exe ENOENT'), { code: 'ENOENT' }), '')
    expect(await readSnippingKeySetting({ release: '10.0.22631' })).toBe('unknown')

    runReg(Object.assign(new Error('timed out'), { code: null, killed: true }), '')
    expect(await readSnippingKeySetting({ release: '10.0.22631' })).toBe('unknown')
  })

  it('a killed process is unknown even when it reports exit code 1, never the "value missing" answer', async () => {
    // Exit code 1 alone means the value does not exist, which reads as 'on' on Windows 11.
    runReg(Object.assign(new Error('timed out'), { code: 1, killed: true }), '')

    expect(await readSnippingKeySetting({ release: '10.0.22631' })).toBe('unknown')
  })
})
