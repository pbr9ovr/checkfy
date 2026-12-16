import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckProgress, CheckResult, CheckStarted } from '../../shared/check'
import { sendEvent } from '../ipc'
import { createCheckBroadcaster, type CheckWindowLike } from './check-ipc'

vi.mock('../ipc', () => ({ sendEvent: vi.fn() }))

const STARTED: CheckStarted = {
  checkId: 'check-1',
  claim: 'The Eiffel Tower is 330 metres tall.',
  source: 'screenshot',
  startedAt: '2026-12-16T10:00:00.000Z'
}

const PROGRESS: CheckProgress = { checkId: 'check-1', stage: 'searching' }

const FINISHED: CheckResult = {
  checkId: 'check-1',
  claim: STARTED.claim,
  source: STARTED.source,
  status: 'no-results',
  rating: null,
  supporting: [],
  contradicting: [],
  explanation: 'The search found no sources for this claim, so there is no rating.',
  reasoning: '',
  modelId: 'checkfy-default',
  finishedAt: '2026-12-16T10:00:05.000Z'
}

function fakeWindow(destroyed = false): CheckWindowLike {
  return { webContents: {} as WebContents, isDestroyed: () => destroyed }
}

beforeEach(() => {
  vi.mocked(sendEvent).mockReset()
})

describe('createCheckBroadcaster', () => {
  it('sends started to check:started and finished to check:finished on every window', () => {
    const windows = [fakeWindow(), fakeWindow(), fakeWindow()]
    const broadcast = createCheckBroadcaster(() => windows)

    broadcast({ type: 'started', payload: STARTED })
    expect(vi.mocked(sendEvent).mock.calls).toEqual(
      windows.map((win) => [win.webContents, 'check:started', STARTED])
    )

    vi.mocked(sendEvent).mockClear()
    broadcast({ type: 'finished', payload: FINISHED })
    expect(vi.mocked(sendEvent).mock.calls).toEqual(
      windows.map((win) => [win.webContents, 'check:finished', FINISHED])
    )
  })

  it('sends progress to check:progress on every live window, and never to check:finished', () => {
    const windows = [fakeWindow(), fakeWindow(true), fakeWindow()]
    const broadcast = createCheckBroadcaster(() => windows)

    broadcast({ type: 'progress', payload: PROGRESS })

    expect(vi.mocked(sendEvent).mock.calls).toEqual([
      [windows[0].webContents, 'check:progress', PROGRESS],
      [windows[2].webContents, 'check:progress', PROGRESS]
    ])
    expect(vi.mocked(sendEvent).mock.calls.map((call) => call[1])).not.toContain('check:finished')
  })

  it('skips destroyed windows', () => {
    const open = fakeWindow()
    const destroyed = fakeWindow(true)
    const broadcast = createCheckBroadcaster(() => [destroyed, open])

    broadcast({ type: 'started', payload: STARTED })

    expect(sendEvent).toHaveBeenCalledTimes(1)
    expect(sendEvent).toHaveBeenCalledWith(open.webContents, 'check:started', STARTED)
  })

  it('reads the windows on every event, so a window opened later gets the next one', () => {
    const windows: CheckWindowLike[] = []
    const broadcast = createCheckBroadcaster(() => windows)

    broadcast({ type: 'started', payload: STARTED })
    expect(sendEvent).not.toHaveBeenCalled()

    const late = fakeWindow()
    windows.push(late)
    broadcast({ type: 'finished', payload: FINISHED })
    expect(sendEvent).toHaveBeenCalledWith(late.webContents, 'check:finished', FINISHED)
  })

  it('a window that fails to take an event does not stop the windows after it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const windows: CheckWindowLike[] = [1, 2, 3].map((id) => ({
      webContents: { id } as unknown as WebContents,
      isDestroyed: () => false
    }))
    vi.mocked(sendEvent).mockImplementationOnce(() => {
      throw new Error('Object has been destroyed')
    })
    const broadcast = createCheckBroadcaster(() => windows)

    expect(() => broadcast({ type: 'finished', payload: FINISHED })).not.toThrow()

    expect(sendEvent).toHaveBeenCalledTimes(3)
    expect(vi.mocked(sendEvent).mock.calls.map((call) => call[0])).toEqual(windows.map((win) => win.webContents))
    // One fixed line: the error text is not repeated.
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).not.toContain('destroyed')
    warn.mockRestore()
  })

  it('sends nothing when no window is open', () => {
    createCheckBroadcaster(() => [])({ type: 'finished', payload: FINISHED })
    expect(sendEvent).not.toHaveBeenCalled()
  })
})
