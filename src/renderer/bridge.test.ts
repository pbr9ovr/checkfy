import { describe, expect, it } from 'vitest'
import { getBridge } from './bridge'
import { installFakeBridge } from './test/fake-bridge'

describe('getBridge', () => {
  it('returns window.checkfy', () => {
    const bridge = installFakeBridge()
    expect(getBridge()).toBe(bridge)
    expect(getBridge()).toBe(window.checkfy)
  })

  it('throws a clear error when missing', () => {
    expect(() => getBridge()).toThrow('CHECKFY bridge is not available')
  })
})
