import { describe, expect, it } from 'vitest'
import { BRIDGE_KEY, BRIDGE_METHODS, INVOKE_CHANNELS } from './ipc'

describe('INVOKE_CHANNELS', () => {
  it('channel names are unique and match <area>:<action>', () => {
    const pattern = /^[a-z]+(-[a-z]+)*:[a-z]+(-[a-z]+)*$/
    for (const channel of INVOKE_CHANNELS) {
      expect(channel).toMatch(pattern)
    }
    expect(new Set(INVOKE_CHANNELS).size).toBe(INVOKE_CHANNELS.length)
  })
})

describe('BRIDGE_METHODS', () => {
  it('are unique', () => {
    expect(new Set(BRIDGE_METHODS).size).toBe(BRIDGE_METHODS.length)
  })
})

describe('BRIDGE_KEY', () => {
  it('is checkfy', () => {
    expect(BRIDGE_KEY).toBe('checkfy')
  })
})
