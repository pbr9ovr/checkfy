/** The attribute on the root element while a window closes; glass.css starts the close motion from it. */
export const CLOSING_ATTRIBUTE = 'data-closing'

// Added to the motion's own duration before the fallback timer closes the window.
const FALLBACK_MARGIN_MS = 50

/** The longest of a computed `animation-duration` list such as `0.16s` or `160ms, 0s`, in milliseconds. */
function longestDurationMs(value: string): number {
  let longest = 0
  for (const part of value.split(',')) {
    const match = /^\s*([\d.]+)(ms|s)\s*$/.exec(part)
    if (match === null) continue
    const ms = Number(match[1]) * (match[2] === 's' ? 1000 : 1)
    if (Number.isFinite(ms)) longest = Math.max(longest, ms)
  }
  return longest
}

/**
 * Closes the window after the close motion of a glass window has played. With no motion running
 * (reduced motion, the plain look, no root element) it closes at once. A second call while closing
 * does nothing.
 */
export function closeWindowWithMotion(close: () => void = () => window.close()): void {
  const html = document.documentElement
  if (html.hasAttribute(CLOSING_ATTRIBUTE)) return
  html.setAttribute(CLOSING_ATTRIBUTE, '')

  const root = document.getElementById('root')
  const style = root === null ? null : window.getComputedStyle(root)
  const name = style?.animationName ?? ''
  const duration = longestDurationMs(style?.animationDuration ?? '')
  if (root === null || name === '' || name === 'none' || duration === 0) {
    close()
    return
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const finish = (): void => {
    root.removeEventListener('animationend', onEnd)
    clearTimeout(timer)
    close()
  }
  // The end of an animation on a child bubbles up here; only the root's own is the window's.
  const onEnd = (event: Event): void => {
    if (event.target === root) finish()
  }
  root.addEventListener('animationend', onEnd)
  timer = setTimeout(finish, duration + FALLBACK_MARGIN_MS)
}
