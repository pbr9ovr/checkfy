import { describe, expect, it, vi } from 'vitest'
import { createToastPresenter } from './toast'
import type { NotificationLike, ToastPresenterDeps } from './toast'

const CONTENT = { title: 'Evidence support 6/10 · ++2 · --1', body: 'Two sources support it.' }

interface FakeNotification extends NotificationLike {
  shown: number
  closed: number
  click(): void
  fail(error: string): void
}

function fakeNotification(options: { showThrows?: boolean } = {}): FakeNotification {
  let onClick: (() => void) | undefined
  let onFailed: ((event: unknown, error: string) => void) | undefined
  const notification: FakeNotification = {
    shown: 0,
    closed: 0,
    show() {
      if (options.showThrows) throw new Error('show failed: secret detail')
      notification.shown += 1
    },
    close() {
      notification.closed += 1
    },
    on(event: 'click' | 'failed', listener: (() => void) | ((event: unknown, error: string) => void)) {
      if (event === 'click') onClick = listener as () => void
      else onFailed = listener as (event: unknown, error: string) => void
      return notification
    },
    click() {
      onClick?.()
    },
    fail(error: string) {
      onFailed?.({}, error)
    }
  }
  return notification
}

function setup(overrides: Partial<ToastPresenterDeps> = {}) {
  const created: FakeNotification[] = []
  const logs: string[] = []
  const create = vi.fn((_options: { title: string; body: string }) => {
    const notification = fakeNotification()
    created.push(notification)
    return notification
  })
  const deps: ToastPresenterDeps = {
    isSupported: () => true,
    create,
    log: (message) => logs.push(message),
    ...overrides
  }
  return { presenter: createToastPresenter(deps), created, logs, create }
}

describe('createToastPresenter', () => {
  it('creates one notification with exactly title and body and shows it', () => {
    const { presenter, created, create } = setup()
    expect(presenter.show(CONTENT, () => {})).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    const options = create.mock.calls[0][0]
    expect(options).toEqual({ title: CONTENT.title, body: CONTENT.body })
    expect(Object.keys(options).sort()).toEqual(['body', 'title'])
    expect(created[0].shown).toBe(1)
  })

  it('a new toast closes the previous one, and the current one stays referenced', () => {
    const { presenter, created } = setup()
    presenter.show(CONTENT, () => {})
    presenter.show(CONTENT, () => {})
    expect(created).toHaveLength(2)
    expect(created[0].closed).toBe(1)
    expect(created[1].closed).toBe(0)
    // The presenter still holds the second toast, so closeCurrent reaches it.
    presenter.closeCurrent()
    expect(created[1].closed).toBe(1)
    expect(created[0].closed).toBe(1)
  })

  it('click calls the handler of that toast', () => {
    const { presenter, created } = setup()
    const first = vi.fn()
    const second = vi.fn()
    presenter.show(CONTENT, first)
    presenter.show(CONTENT, second)
    created[1].click()
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })

  it('a click on a toast that was closed still calls its own handler', () => {
    const { presenter, created } = setup()
    const first = vi.fn()
    presenter.show(CONTENT, first)
    presenter.show(CONTENT, () => {})
    created[0].click()
    expect(first).toHaveBeenCalledTimes(1)
  })

  it('unsupported creates nothing, logs and returns false', () => {
    const { presenter, create, logs } = setup({ isSupported: () => false })
    expect(presenter.show(CONTENT, () => {})).toBe(false)
    expect(create).not.toHaveBeenCalled()
    expect(logs).toEqual(['CHECKFY: notifications are not supported here'])
  })

  it('unsupported still closes the toast that was showing', () => {
    let supported = true
    const { presenter, created } = setup({ isSupported: () => supported })
    presenter.show(CONTENT, () => {})
    supported = false
    presenter.show(CONTENT, () => {})
    expect(created[0].closed).toBe(1)
  })

  it('a throwing create logs a fixed text and returns false', () => {
    const { presenter, logs } = setup({
      create: () => {
        throw new Error('create failed: secret detail')
      }
    })
    expect(presenter.show(CONTENT, () => {})).toBe(false)
    expect(logs).toEqual(['CHECKFY: the notification could not be shown'])
    // Nothing is held, so closing is a no-op.
    expect(() => presenter.closeCurrent()).not.toThrow()
  })

  it('a throwing show logs a fixed text, returns false and keeps no current toast', () => {
    const broken = fakeNotification({ showThrows: true })
    const { presenter, logs } = setup({ create: () => broken })
    expect(presenter.show(CONTENT, () => {})).toBe(false)
    expect(logs).toEqual(['CHECKFY: the notification could not be shown'])
    presenter.closeCurrent()
    expect(broken.closed).toBe(0)
  })

  it('failed logs the Windows error text', () => {
    const { presenter, created, logs } = setup()
    presenter.show(CONTENT, () => {})
    created[0].fail('The system refused the toast')
    expect(logs).toEqual(['CHECKFY: the notification could not be shown (The system refused the toast)'])
  })

  it('closeCurrent closes once and is a no-op without a toast', () => {
    const { presenter, created } = setup()
    expect(() => presenter.closeCurrent()).not.toThrow()
    presenter.show(CONTENT, () => {})
    presenter.closeCurrent()
    presenter.closeCurrent()
    expect(created[0].closed).toBe(1)
  })

  it('a close that throws is swallowed and the toast is released', () => {
    const throwing = fakeNotification()
    throwing.close = () => {
      throw new Error('close failed')
    }
    const closeSpy = vi.spyOn(throwing, 'close')
    const { presenter } = setup({ create: () => throwing })
    presenter.show(CONTENT, () => {})
    expect(() => presenter.closeCurrent()).not.toThrow()
    presenter.closeCurrent()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })
})
