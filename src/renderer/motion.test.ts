import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOSING_ATTRIBUTE, closeWindowWithMotion } from './motion'

function stubAnimation(animationName: string, animationDuration: string): void {
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    animationName,
    animationDuration
  } as unknown as CSSStyleDeclaration)
}

function endAnimation(target: Element): void {
  target.dispatchEvent(new Event('animationend'))
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"><p id="inner">x</p></div>'
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
  document.body.innerHTML = ''
})

describe('closeWindowWithMotion', () => {
  it('closes at once when there is no animation', () => {
    const close = vi.fn()

    closeWindowWithMotion(close)

    expect(CLOSING_ATTRIBUTE).toBe('data-closing')
    expect(document.documentElement).toHaveAttribute(CLOSING_ATTRIBUTE)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes at once for animation none, a zero duration, or a missing root', () => {
    for (const [name, duration] of [
      ['none', '0.16s'],
      ['glass-close', '0s'],
      ['glass-close', '0s, 0ms']
    ]) {
      const close = vi.fn()
      stubAnimation(name, duration)

      closeWindowWithMotion(close)

      expect(close, `${name} ${duration}`).toHaveBeenCalledTimes(1)
      document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
      vi.restoreAllMocks()
    }

    document.body.innerHTML = ''
    const close = vi.fn()
    closeWindowWithMotion(close)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('waits for animationend when an animation runs, then closes once', () => {
    const close = vi.fn()
    stubAnimation('glass-close', '0.16s')

    closeWindowWithMotion(close)

    expect(document.documentElement).toHaveAttribute(CLOSING_ATTRIBUTE)
    expect(close).not.toHaveBeenCalled()

    // An animation that ends on a child of the root is not the window's.
    endAnimation(document.getElementById('inner')!)
    expect(close).not.toHaveBeenCalled()

    endAnimation(document.getElementById('root')!)
    endAnimation(document.getElementById('root')!)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes on the fallback timer when animationend never comes', () => {
    vi.useFakeTimers()
    const close = vi.fn()
    stubAnimation('glass-close', '160ms')

    closeWindowWithMotion(close)

    vi.advanceTimersByTime(209)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(close).toHaveBeenCalledTimes(1)

    // A late animationend finds nothing left to do.
    endAnimation(document.getElementById('root')!)
    vi.advanceTimersByTime(1000)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('a second call while closing does nothing', () => {
    vi.useFakeTimers()
    const close = vi.fn()
    stubAnimation('glass-close', '0.16s')

    closeWindowWithMotion(close)
    closeWindowWithMotion(close)
    endAnimation(document.getElementById('root')!)
    closeWindowWithMotion(close)
    vi.advanceTimersByTime(1000)

    expect(close).toHaveBeenCalledTimes(1)
  })

  it('a second call after an immediate close does nothing', () => {
    const close = vi.fn()

    closeWindowWithMotion(close)
    closeWindowWithMotion(close)

    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes the window by default', () => {
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined)

    closeWindowWithMotion()

    expect(closeSpy).toHaveBeenCalledTimes(1)
  })
})
