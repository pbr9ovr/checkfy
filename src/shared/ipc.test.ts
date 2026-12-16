import { describe, expect, it } from 'vitest'
import { BRIDGE_KEY, BRIDGE_METHODS, EVENT_CHANNELS, INVOKE_CHANNELS, type IpcInvokeContract } from './ipc'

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

  it('INVOKE_CHANNELS has result:get-state, result:open-analysis and result:open-link', () => {
    expect(INVOKE_CHANNELS).toEqual(
      expect.arrayContaining(['result:get-state', 'result:open-analysis', 'result:open-link'])
    )
  })

  it('INVOKE_CHANNELS has model:list and model:select', () => {
    expect(INVOKE_CHANNELS).toEqual(expect.arrayContaining(['model:list', 'model:select']))
  })

  it('INVOKE_CHANNELS has check:cancel, and it names the check it ends', () => {
    expect(INVOKE_CHANNELS).toContain('check:cancel')
    // Compile-time pin, checked by `npm run typecheck`: one string argument, never none.
    const named: IpcInvokeContract['check:cancel']['args'] = ['check-1']
    // @ts-expect-error a Cancel with no check id would end whatever check runs now
    const unnamed: IpcInvokeContract['check:cancel']['args'] = []
    expect([named.length, unnamed.length]).toEqual([1, 0])
  })
})

describe('EVENT_CHANNELS', () => {
  it('are check:started, check:progress and check:finished, unique, and match <area>:<action>', () => {
    const pattern = /^[a-z]+(-[a-z]+)*:[a-z]+(-[a-z]+)*$/
    expect([...EVENT_CHANNELS].sort()).toEqual(['check:finished', 'check:progress', 'check:started'])
    for (const channel of EVENT_CHANNELS) {
      expect(channel).toMatch(pattern)
    }
    expect(new Set(EVENT_CHANNELS).size).toBe(EVENT_CHANNELS.length)
  })

  it('share no name with an invoke channel', () => {
    for (const channel of EVENT_CHANNELS) {
      expect(INVOKE_CHANNELS).not.toContain(channel)
    }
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

  it('has onCheckStarted and onCheckFinished', () => {
    expect(BRIDGE_METHODS).toEqual(expect.arrayContaining(['onCheckStarted', 'onCheckFinished']))
  })

  it('has cancelCheck and onCheckProgress', () => {
    expect(BRIDGE_METHODS).toEqual(expect.arrayContaining(['cancelCheck', 'onCheckProgress']))
  })

  it('BRIDGE_METHODS has getResultState, openAnalysis and openLink', () => {
    expect(BRIDGE_METHODS).toEqual(
      expect.arrayContaining(['getResultState', 'openAnalysis', 'openLink'])
    )
  })

  it('BRIDGE_METHODS has listModels and selectModel', () => {
    expect(BRIDGE_METHODS).toEqual(expect.arrayContaining(['listModels', 'selectModel']))
  })
})

describe('BRIDGE_KEY', () => {
  it('is checkfy', () => {
    expect(BRIDGE_KEY).toBe('checkfy')
  })
})
