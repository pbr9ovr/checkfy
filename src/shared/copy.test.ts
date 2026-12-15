import { describe, expect, it } from 'vitest'
import { COPY, fillCopy } from './copy'

describe('fillCopy', () => {
  it('replaces every placeholder', () => {
    expect(fillCopy('Version {version}', { version: '1.2.3' })).toBe('Version 1.2.3')
    expect(fillCopy('{v} and {v}', { v: 'x' })).toBe('x and x')
  })

  it('replaces numeric values', () => {
    expect(fillCopy('Step {n}', { n: 2 })).toBe('Step 2')
  })

  it('throws on a missing value', () => {
    expect(() => fillCopy('Version {version}', {})).toThrow('fillCopy: no value for {version}')
  })

  it('ignores extra values', () => {
    expect(fillCopy('Version {version}', { version: '1.2.3', extra: 'unused' })).toBe(
      'Version 1.2.3'
    )
  })
})

describe('COPY', () => {
  it('app name is CHECKFY', () => {
    expect(COPY.app.name).toBe('CHECKFY')
  })
})
