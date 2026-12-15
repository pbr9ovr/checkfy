import { describe, expect, it } from 'vitest'
import { listSourceFiles } from './source-files'

const PLATFORM_FILE = 'src/main/platform.ts'
const PLATFORM_LITERAL = /(['"`])(?:darwin|linux|mas|freebsd|openbsd)\1/

const files = listSourceFiles(['src', 'config', 'scripts'], ['.ts', '.tsx'])

function platformLiteralLines(text: string): number[] {
  const lines: number[] = []
  text.split('\n').forEach((line, index) => {
    if (PLATFORM_LITERAL.test(line)) lines.push(index + 1)
  })
  return lines
}

describe('windows only', () => {
  it('scans the source files it should', () => {
    const paths = files.map((file) => file.path)
    expect(paths).toContain(PLATFORM_FILE)
    expect(paths).toContain('src/main/index.ts')
    expect(paths).toContain('config/csp.ts')
    expect(paths).toContain('scripts/checks/source-files.ts')
  })

  it('no mac/linux platform strings in src, config or scripts', () => {
    const violations = files.flatMap((file) =>
      platformLiteralLines(file.text).map((line) => `${file.path}:${line}`)
    )
    expect(violations).toEqual([])
  })

  it('process.platform only in platform.ts', () => {
    const readers = files.filter((file) => file.text.includes('process.platform')).map((file) => file.path)
    expect(readers).toEqual([PLATFORM_FILE])
  })

  it('the platform literal pattern catches each quote style and only whole literals', () => {
    for (const name of ['darwin', 'linux', 'mas', 'freebsd', 'openbsd']) {
      for (const quote of ["'", '"', '`']) {
        expect(PLATFORM_LITERAL.test(`x === ${quote}${name}${quote}`), `${quote}${name}${quote}`).toBe(true)
      }
    }
    for (const text of ["'win32'", "'linux-x64'", "'mask'", '"darwin\'', 'const massive = 1']) {
      expect(PLATFORM_LITERAL.test(text), text).toBe(false)
    }
  })
})
