import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runtimePackageDirs } from './runtime-deps'

interface Manifest {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

// The fixture repository sits one level below a scratch folder, so a test can plant a package above it.
let scratch: string
let repoRoot: string

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'checkfy-runtime-deps-'))
  repoRoot = join(scratch, 'repo')
  mkdirSync(repoRoot)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** Installs a package at `<repoRoot>/<dir>`, where `dir` is a repo-relative POSIX path. */
function install(dir: string, manifest: Manifest = {}): void {
  const absolute = join(repoRoot, ...dir.split('/'))
  mkdirSync(absolute, { recursive: true })
  writeFileSync(join(absolute, 'package.json'), JSON.stringify({ name: dir, version: '1.0.0', ...manifest }))
}

describe('runtimePackageDirs', () => {
  it('returns the root and its dependencies as repo-relative POSIX directories', () => {
    install('node_modules/a', { dependencies: { b: '^1.0.0' } })
    install('node_modules/b')

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual(['node_modules/a', 'node_modules/b'])
  })

  it('walks up from a nested package to the repository root, the way Node does', () => {
    install('node_modules/a', { dependencies: { c: '^1.0.0' } })
    install('node_modules/a/node_modules/c', { dependencies: { b: '^1.0.0' } })
    install('node_modules/b')

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual([
      'node_modules/a',
      'node_modules/a/node_modules/c',
      'node_modules/b'
    ])
  })

  it('prefers the nested copy of a package over the hoisted one', () => {
    install('node_modules/a', { dependencies: { b: '^2.0.0' } })
    install('node_modules/a/node_modules/b')
    install('node_modules/b')

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual(['node_modules/a', 'node_modules/a/node_modules/b'])
  })

  it('finds scoped packages', () => {
    install('node_modules/a', { dependencies: { '@scope/b': '^1.0.0' } })
    install('node_modules/@scope/b')

    expect(runtimePackageDirs(['a', '@scope/b'], repoRoot)).toEqual(['node_modules/@scope/b', 'node_modules/a'])
  })

  it('includes an installed optional dependency', () => {
    install('node_modules/a', { optionalDependencies: { b: '^1.0.0' } })
    install('node_modules/b')

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual(['node_modules/a', 'node_modules/b'])
  })

  it('skips an optional dependency that is not installed', () => {
    install('node_modules/a', { dependencies: { b: '^1.0.0' }, optionalDependencies: { gone: '^1.0.0' } })
    install('node_modules/b')

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual(['node_modules/a', 'node_modules/b'])
  })

  it('terminates on a dependency cycle', () => {
    install('node_modules/a', { dependencies: { b: '^1.0.0' } })
    install('node_modules/b', { dependencies: { a: '^1.0.0' } })

    expect(runtimePackageDirs(['a'], repoRoot)).toEqual(['node_modules/a', 'node_modules/b'])
  })

  it('returns each directory once, sorted, however many packages reach it', () => {
    install('node_modules/z', { dependencies: { shared: '^1.0.0' } })
    install('node_modules/m', { dependencies: { shared: '^1.0.0', z: '^1.0.0' } })
    install('node_modules/shared')

    expect(runtimePackageDirs(['z', 'm', 'z'], repoRoot)).toEqual([
      'node_modules/m',
      'node_modules/shared',
      'node_modules/z'
    ])
  })

  it('throws when a requested root is not installed, naming roots as the requester', () => {
    install('node_modules/a')

    expect(() => runtimePackageDirs(['a', 'missing'], repoRoot)).toThrow(
      'Cannot find installed package missing required by roots'
    )
  })

  it('throws when a required dependency is not installed, naming the requesting package', () => {
    install('node_modules/a', { dependencies: { missing: '^1.0.0' } })

    expect(() => runtimePackageDirs(['a'], repoRoot)).toThrow(
      'Cannot find installed package missing required by a'
    )
  })

  it('does not look above the repository root', () => {
    install('node_modules/a', { dependencies: { b: '^1.0.0' } })
    const above = join(scratch, 'node_modules', 'b')
    mkdirSync(above, { recursive: true })
    writeFileSync(join(above, 'package.json'), JSON.stringify({ name: 'b', version: '1.0.0' }))

    expect(() => runtimePackageDirs(['a'], repoRoot)).toThrow('Cannot find installed package b required by a')
  })
})
