import { describe, expect, it, vi } from 'vitest'
import { applyNavigationGuards, hardenSession } from './security'

type Listener = (event: { url: string; preventDefault: () => void }) => void

function fakeContents() {
  const listeners = new Map<string, Listener>()
  let openHandler: (() => unknown) | undefined
  const contents = {
    setWindowOpenHandler: vi.fn((handler: () => unknown) => {
      openHandler = handler
    }),
    on: vi.fn((event: string, listener: Listener) => {
      listeners.set(event, listener)
    })
  }
  return {
    contents,
    openWindow: () => openHandler?.(),
    emit(event: string, url = '') {
      const preventDefault = vi.fn()
      listeners.get(event)?.({ url, preventDefault })
      return preventDefault
    }
  }
}

describe('hardenSession', () => {
  function fakeSession() {
    let requestHandler: ((...args: unknown[]) => void) | undefined
    let checkHandler: ((...args: unknown[]) => unknown) | undefined
    const ses = {
      setPermissionRequestHandler: vi.fn((handler: typeof requestHandler) => {
        requestHandler = handler
      }),
      setPermissionCheckHandler: vi.fn((handler: typeof checkHandler) => {
        checkHandler = handler
      })
    }
    return { ses, request: () => requestHandler, check: () => checkHandler }
  }

  it('denies every permission request', () => {
    const { ses, request } = fakeSession()
    hardenSession(ses as never)
    const callback = vi.fn()

    for (const permission of ['media', 'notifications', 'geolocation', 'clipboard-read']) {
      request()?.({}, permission, callback)
    }

    expect(callback).toHaveBeenCalledTimes(4)
    expect(callback.mock.calls.every(([granted]) => granted === false)).toBe(true)
  })

  it('denies every permission check', () => {
    const { ses, check } = fakeSession()
    hardenSession(ses as never)

    for (const permission of ['media', 'notifications', 'geolocation', 'clipboard-read']) {
      expect(check()?.(null, permission, 'file:///', {})).toBe(false)
    }
  })
})

describe('applyNavigationGuards', () => {
  const allowed = 'file:///app/index.html'
  const isAllowedUrl = (url: string) => url === allowed

  it('denies window.open', () => {
    const fake = fakeContents()
    applyNavigationGuards(fake.contents as never, isAllowedUrl)

    expect(fake.openWindow()).toEqual({ action: 'deny' })
  })

  it('prevents will-navigate to an outside URL', () => {
    const fake = fakeContents()
    applyNavigationGuards(fake.contents as never, isAllowedUrl)

    expect(fake.emit('will-navigate', 'https://example.com/')).toHaveBeenCalledTimes(1)
  })

  it('allows will-navigate to the app URL', () => {
    const fake = fakeContents()
    applyNavigationGuards(fake.contents as never, isAllowedUrl)

    expect(fake.emit('will-navigate', allowed)).not.toHaveBeenCalled()
  })

  it('prevents will-redirect outside, and allows it inside', () => {
    const fake = fakeContents()
    applyNavigationGuards(fake.contents as never, isAllowedUrl)

    expect(fake.emit('will-redirect', 'https://example.com/')).toHaveBeenCalledTimes(1)
    expect(fake.emit('will-redirect', allowed)).not.toHaveBeenCalled()
  })

  it('always prevents will-attach-webview', () => {
    const fake = fakeContents()
    applyNavigationGuards(fake.contents as never, () => true)

    expect(fake.emit('will-attach-webview', allowed)).toHaveBeenCalledTimes(1)
  })
})
