import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listBuiltFiles } from './built-files'

describe('listBuiltFiles', () => {
  let dir = ''

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'checkfy-built-files-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('throws a clear message when the build output is missing', () => {
    const missing = join(dir, 'out')
    expect(() => listBuiltFiles(missing)).toThrow(`No build output at ${missing}; run the build first`)
  })

  it('reads a nested file as latin1, so a non-UTF8 byte keeps its place and its neighbours', () => {
    mkdirSync(join(dir, 'main', 'deep'), { recursive: true })
    writeFileSync(join(dir, 'main', 'deep', 'blob.bin'), Buffer.from([0x61, 0xff, 0xfe, 0x62]))
    const files = listBuiltFiles(dir)
    expect(files).toHaveLength(1)
    expect(files[0].text).toBe('aÿþb')
    expect(files[0].text.indexOf('b')).toBe(3)
  })

  it('lists every file whatever its extension, with POSIX separators, in a stable order', () => {
    mkdirSync(join(dir, 'renderer', 'assets'), { recursive: true })
    writeFileSync(join(dir, 'renderer', 'assets', 'index.js'), 'one')
    writeFileSync(join(dir, 'renderer', 'index.html'), 'two')
    writeFileSync(join(dir, 'noext'), 'three')
    const files = listBuiltFiles(dir)
    // The fixture sits outside the repository, so only the tail of each path is the same on every machine.
    expect(files).toHaveLength(3)
    for (const file of files) expect(file.path).not.toContain('\\')
    expect(files.map((file) => file.path)).toEqual([...files.map((file) => file.path)].sort())
    expect(files.find((file) => file.path.endsWith('/renderer/assets/index.js'))?.text).toBe('one')
    expect(files.find((file) => file.path.endsWith('/renderer/index.html'))?.text).toBe('two')
    expect(files.find((file) => file.path.endsWith('/noext'))?.text).toBe('three')
  })
})
