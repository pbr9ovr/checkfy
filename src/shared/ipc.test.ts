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

  it('contract has the shortcut and capture channels', () => {
    expect(INVOKE_CHANNELS).toEqual(
      expect.arrayContaining([
        'shortcut:get-status',
        'shortcut:apply',
        'capture:get-frame',
        'capture:submit-region',
        'capture:cancel'
      ])
    )
  })

  it('contract has the claim channels', () => {
    expect(INVOKE_CHANNELS).toEqual(
      expect.arrayContaining(['claim:get-draft', 'claim:confirm', 'claim:cancel'])
    )
  })
})

describe('BRIDGE_METHODS', () => {
  it('are unique', () => {
    expect(new Set(BRIDGE_METHODS).size).toBe(BRIDGE_METHODS.length)
  })

  it('has the five new methods', () => {
    expect(BRIDGE_METHODS).toEqual(
      expect.arrayContaining([
        'getShortcutStatus',
        'applyShortcuts',
        'getCaptureFrame',
        'submitRegion',
        'cancelCapture'
      ])
    )
  })

  it('has getClaimDraft, confirmClaim and cancelClaim', () => {
    expect(BRIDGE_METHODS).toEqual(
      expect.arrayContaining(['getClaimDraft', 'confirmClaim', 'cancelClaim'])
    )
  })
})

describe('BRIDGE_KEY', () => {
  it('is checkfy', () => {
    expect(BRIDGE_KEY).toBe('checkfy')
  })
})
