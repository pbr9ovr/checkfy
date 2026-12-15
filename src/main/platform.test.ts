import { platform } from 'node:os'
import { describe, expect, it } from 'vitest'
import { isSupportedPlatform } from './platform'

describe('isSupportedPlatform', () => {
  it('only win32 is supported', () => {
    expect(isSupportedPlatform('win32')).toBe(true)
    expect(isSupportedPlatform('darwin')).toBe(false)
    expect(isSupportedPlatform('linux')).toBe(false)
    expect(isSupportedPlatform('freebsd')).toBe(false)
  })

  it('defaults to the running platform', () => {
    expect(isSupportedPlatform()).toBe(platform() === 'win32')
  })
})
