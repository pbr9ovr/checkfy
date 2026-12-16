import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaimDraftResult, ConfirmClaimResult } from '../../shared/claim'
import type { ClaimReviewSession } from './claim-flow'

const fakes = vi.hoisted(() => {
  const state = {
    created: [] as FakeWindow[],
    options: [] as Record<string, unknown>[],
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    handledContents: [] as unknown[],
    handleInvoke: vi.fn(),
    getCursorScreenPoint: vi.fn(),
    getDisplayNearestPoint: vi.fn()
  }

  class FakeWindow {
    calls: string[] = []
    destroyed = false
    destroy = vi.fn(() => {
      this.calls.push('destroy')
      this.destroyed = true
    })
    isDestroyed = vi.fn(() => this.destroyed)
    show = vi.fn(() => {
      this.calls.push('show')
    })
    focus = vi.fn(() => {
      this.calls.push('focus')
    })
    webContents = { ipc: { handle: vi.fn() } }
    private listeners = new Map<string, Array<() => void>>()

    once(event: string, listener: () => void) {
      this.on(event, listener)
    }

    on(event: string, listener: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    }

    emit(event: string) {
      for (const listener of this.listeners.get(event) ?? []) listener()
    }
  }

  return { state, FakeWindow }
})

vi.mock('../window', () => ({
  createSecureWindow: (options: Record<string, unknown>) => {
    const window = new fakes.FakeWindow()
    fakes.state.created.push(window)
    fakes.state.options.push(options)
    return window
  }
}))

vi.mock('../window-ipc', () => ({
  handleWindowInvoke: (
    contents: unknown,
    channel: string,
    handler: (...args: unknown[]) => unknown
  ) => {
    fakes.state.handledContents.push(contents)
    fakes.state.handlers.set(channel, handler)
  }
}))

vi.mock('../ipc', () => ({ handleInvoke: fakes.state.handleInvoke }))

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: fakes.state.getCursorScreenPoint,
    getDisplayNearestPoint: fakes.state.getDisplayNearestPoint
  }
}))

import {
  CLAIM_WINDOW_SIZE,
  centeredBounds,
  cursorWorkArea,
  disableSpellChecker,
  openClaimReviewWindow
} from './claim-window'

const draftResult: ClaimDraftResult = {
  ok: true,
  draft: {
    text: 'The sky is green',
    source: 'screenshot',
    ocr: 'found',
    truncated: false,
    image: { png: new Uint8Array([1, 2, 3]), width: 40, height: 20 }
  }
}

function makeSession() {
  return {
    getDraft: vi.fn(async (): Promise<ClaimDraftResult> => draftResult),
    confirm: vi.fn((_text: string): ConfirmClaimResult => ({ ok: true })),
    cancel: vi.fn((): void => undefined)
  } satisfies ClaimReviewSession
}

const workArea = { x: -1920, y: 40, width: 1920, height: 1040 }
const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.options.length = 0
  fakes.state.handlers.clear()
  fakes.state.handledContents.length = 0
  fakes.state.handleInvoke.mockClear()
  fakes.state.getCursorScreenPoint.mockReset()
  fakes.state.getDisplayNearestPoint.mockReset()
})

describe('centeredBounds', () => {
  it('centres the window on the work area', () => {
    expect(centeredBounds(workArea, { width: 560, height: 520 })).toEqual({
      x: -1920 + 680,
      y: 40 + 260,
      width: 560,
      height: 520
    })
  })

  it('rounds a half pixel offset', () => {
    expect(centeredBounds({ x: 0, y: 0, width: 1001, height: 801 }, { width: 560, height: 520 })).toEqual({
      x: 221,
      y: 141,
      width: 560,
      height: 520
    })
  })

  it('clamps to a work area smaller than the window', () => {
    expect(centeredBounds({ x: 100, y: 50, width: 400, height: 300 }, CLAIM_WINDOW_SIZE)).toEqual({
      x: 100,
      y: 50,
      width: 400,
      height: 300
    })
  })
})

describe('openClaimReviewWindow', () => {
  it('creates a hidden claim-review window centred on the work area', () => {
    openClaimReviewWindow(makeSession(), { workArea })

    expect(CLAIM_WINDOW_SIZE).toEqual({ width: 560, height: 520 })
    expect(fakes.state.options).toHaveLength(1)
    expect(fakes.state.options[0]).toEqual({
      view: 'claim-review',
      ...centeredBounds(workArea, { width: 560, height: 520 }),
      minWidth: 420,
      minHeight: 420,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      showWhenReady: false
    })
  })

  it('registers the three claim channels and window:close on this window only', () => {
    openClaimReviewWindow(makeSession(), { workArea })

    expect([...fakes.state.handlers.keys()].sort()).toEqual([
      'claim:cancel',
      'claim:confirm',
      'claim:get-draft',
      'window:close'
    ])
    expect(fakes.state.handledContents).toHaveLength(4)
    expect(fakes.state.handledContents.every((contents) => contents === lastWindow().webContents)).toBe(true)
    expect(fakes.state.handleInvoke).not.toHaveBeenCalled()
  })

  it('claim:confirm with a non-string throws and does not reach the session', () => {
    const session = makeSession()
    openClaimReviewWindow(session, { workArea })
    const confirm = fakes.state.handlers.get('claim:confirm')!

    expect(() => confirm(undefined)).toThrow('claim:confirm: invalid text')
    expect(() => confirm(42)).toThrow('claim:confirm: invalid text')
    expect(() => confirm({ text: 'x' })).toThrow('claim:confirm: invalid text')
    expect(session.confirm).not.toHaveBeenCalled()
  })

  it('claim:confirm passes the string to session.confirm and returns its result', () => {
    const session = makeSession()
    const result: ConfirmClaimResult = { ok: false, reason: 'not-ready' }
    session.confirm.mockReturnValueOnce(result)
    openClaimReviewWindow(session, { workArea })

    expect(fakes.state.handlers.get('claim:confirm')!('  untrimmed text  ')).toBe(result)
    expect(session.confirm).toHaveBeenCalledTimes(1)
    expect(session.confirm).toHaveBeenCalledWith('  untrimmed text  ')
  })

  it('claim:get-draft and claim:cancel call the session', async () => {
    const session = makeSession()
    openClaimReviewWindow(session, { workArea })

    await expect(fakes.state.handlers.get('claim:get-draft')!()).resolves.toBe(draftResult)
    expect(session.getDraft).toHaveBeenCalledTimes(1)

    expect(fakes.state.handlers.get('claim:cancel')!()).toBeUndefined()
    expect(session.cancel).toHaveBeenCalledTimes(1)
  })

  it('ready-to-show shows and focuses', () => {
    openClaimReviewWindow(makeSession(), { workArea })
    const window = lastWindow()

    expect(window.calls).toEqual([])
    window.emit('ready-to-show')

    expect(window.calls).toEqual(['show', 'focus'])
  })

  it('close destroys once; onClosed fires on closed', () => {
    const handle = openClaimReviewWindow(makeSession(), { workArea })
    const window = lastWindow()
    const first = vi.fn()
    const second = vi.fn()
    handle.onClosed(first)
    handle.onClosed(second)

    expect(first).not.toHaveBeenCalled()

    handle.close()
    handle.close()
    expect(window.destroy).toHaveBeenCalledTimes(1)

    window.emit('closed')
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('close does nothing when the window is already destroyed', () => {
    const handle = openClaimReviewWindow(makeSession(), { workArea })
    const window = lastWindow()
    window.destroyed = true

    handle.close()

    expect(window.destroy).not.toHaveBeenCalled()
  })
})

describe('cursorWorkArea', () => {
  it("returns the nearest display's work area", () => {
    const point = { x: 2400, y: 300 }
    const area = { x: 1920, y: 0, width: 2560, height: 1400 }
    fakes.state.getCursorScreenPoint.mockReturnValue(point)
    fakes.state.getDisplayNearestPoint.mockReturnValue({ workArea: area })

    expect(cursorWorkArea()).toBe(area)
    expect(fakes.state.getDisplayNearestPoint).toHaveBeenCalledWith(point)
  })
})

describe('disableSpellChecker', () => {
  it('turns the session spellchecker off', () => {
    const ses = { setSpellCheckerEnabled: vi.fn() }

    disableSpellChecker(ses)

    expect(ses.setSpellCheckerEnabled).toHaveBeenCalledTimes(1)
    expect(ses.setSpellCheckerEnabled).toHaveBeenCalledWith(false)
  })
})
