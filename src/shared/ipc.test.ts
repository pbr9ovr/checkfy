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

  it('INVOKE_CHANNELS has the shell channels: capture:start, claim:review-text, settings:get and settings:update', () => {
    expect(INVOKE_CHANNELS).toEqual(
      expect.arrayContaining(['capture:start', 'claim:review-text', 'settings:get', 'settings:update'])
    )
  })

  it('the shell channels take what the shell sends and answer what it shows', () => {
    // Compile-time pins, checked by `npm run typecheck`.
    const start: IpcInvokeContract['capture:start']['args'] = []
    const review: IpcInvokeContract['claim:review-text']['args'] = ['Water boils.']
    const patch: IpcInvokeContract['settings:update']['args'] = [{ reviewCaptureBeforeSending: false }]
    const reviewed: IpcInvokeContract['claim:review-text']['result'] = { ok: false, reason: 'empty' }
    const settings: IpcInvokeContract['settings:get']['result'] = {
      reviewCaptureBeforeSending: true,
      historyEnabled: true
    }
    // @ts-expect-error a patch may name only the editable settings
    const model: IpcInvokeContract['settings:update']['args'] = [{ modelId: 'checkfy-default' }]
    expect([start.length, review.length, patch.length, model.length]).toEqual([0, 1, 1, 1])
    expect(reviewed.ok).toBe(false)
    expect(settings).toEqual({ reviewCaptureBeforeSending: true, historyEnabled: true })
  })

  it('INVOKE_CHANNELS has url:fetch-claim, which takes one address and answers a UrlClaimResult', () => {
    expect(INVOKE_CHANNELS).toContain('url:fetch-claim')
    // Compile-time pins, checked by `npm run typecheck`: one string in, a headline or one typed failure out.
    const args: IpcInvokeContract['url:fetch-claim']['args'] = ['https://news.example/article']
    const found: IpcInvokeContract['url:fetch-claim']['result'] = { ok: true, headline: 'A headline', cut: false }
    const failed: IpcInvokeContract['url:fetch-claim']['result'] = { ok: false, reason: 'blocked-address' }
    // @ts-expect-error a request with no address is not part of the contract
    const empty: IpcInvokeContract['url:fetch-claim']['args'] = []
    // @ts-expect-error the page text never travels back: only the headline and whether it was cut
    const withPage: IpcInvokeContract['url:fetch-claim']['result'] = { ok: true, headline: 'A', cut: false, html: '<p>' }
    expect([args.length, empty.length]).toEqual([1, 0])
    expect([found.ok, failed.ok, withPage.ok]).toEqual([true, false, true])
  })

  it('INVOKE_CHANNELS has the five history channels', () => {
    expect(INVOKE_CHANNELS).toEqual(
      expect.arrayContaining(['history:list', 'history:get', 'history:delete', 'history:clear', 'history:recheck'])
    )
  })

  it('the history channels take an id (or a list request) and never carry a claim or an image into main', () => {
    // Compile-time pins, checked by `npm run typecheck`.
    const list: IpcInvokeContract['history:list']['args'] = [{ before: null, limit: 50 }]
    const get: IpcInvokeContract['history:get']['args'] = ['1765886400000-0a1b2c3d']
    const recheck: IpcInvokeContract['history:recheck']['args'] = ['1765886400000-0a1b2c3d']
    const clear: IpcInvokeContract['history:clear']['args'] = []
    const refused: IpcInvokeContract['history:recheck']['result'] = { ok: false, reason: 'too-long' }
    // @ts-expect-error a re-check names a saved check; the claim text never comes from the renderer
    const withText: IpcInvokeContract['history:recheck']['args'] = ['1765886400000-0a1b2c3d', 'text']
    expect([list.length, get.length, recheck.length, clear.length, withText.length]).toEqual([1, 1, 1, 0, 2])
    expect(refused.ok).toBe(false)
  })
})

describe('EVENT_CHANNELS', () => {
  it('are check:started, check:progress, check:finished and history:changed, unique, and match <area>:<action>', () => {
    const pattern = /^[a-z]+(-[a-z]+)*:[a-z]+(-[a-z]+)*$/
    expect([...EVENT_CHANNELS].sort()).toEqual([
      'check:finished',
      'check:progress',
      'check:started',
      'history:changed'
    ])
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

  it('BRIDGE_METHODS has startCapture, reviewTextClaim, getSettings and updateSettings', () => {
    expect(BRIDGE_METHODS).toEqual(
      expect.arrayContaining(['startCapture', 'reviewTextClaim', 'getSettings', 'updateSettings'])
    )
  })

  it('BRIDGE_METHODS has fetchUrlClaim', () => {
    expect(BRIDGE_METHODS).toContain('fetchUrlClaim')
  })

  it('BRIDGE_METHODS has the six history methods', () => {
    expect(BRIDGE_METHODS).toEqual(
      expect.arrayContaining([
        'listHistory',
        'getHistoryEntry',
        'deleteHistoryEntry',
        'clearHistory',
        'recheckHistoryEntry',
        'onHistoryChanged'
      ])
    )
  })
})

describe('BRIDGE_KEY', () => {
  it('is checkfy', () => {
    expect(BRIDGE_KEY).toBe('checkfy')
  })
})
