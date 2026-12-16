// Shows the "result ready" toast through an injected notification factory. This module imports no
// Electron: index.ts wraps the real notification and passes it in as `create`.

import type { ToastContent } from './toast-content'

export interface NotificationLike {
  show(): void
  close(): void
  on(event: 'click', listener: () => void): unknown
  on(event: 'failed', listener: (event: unknown, error: string) => void): unknown
}

export interface ToastPresenterDeps {
  isSupported(): boolean
  create(options: { title: string; body: string }): NotificationLike
  log(message: string): void
}

export interface ToastPresenter {
  /** Replaces the current toast. Returns false when no toast could be shown. */
  show(content: ToastContent, onClick: () => void): boolean
  closeCurrent(): void
}

export function createToastPresenter(deps: ToastPresenterDeps): ToastPresenter {
  // Holding the toast keeps it from being garbage collected, which would drop its click handler
  // while it still sits in the notification center.
  let current: NotificationLike | null = null

  function closeCurrent(): void {
    const toast = current
    current = null
    if (toast === null) return
    try {
      toast.close()
    } catch {
      // A toast that is already gone cannot be closed again; nothing is left to release.
    }
  }

  function show(content: ToastContent, onClick: () => void): boolean {
    closeCurrent()
    if (!deps.isSupported()) {
      deps.log('CHECKFY: notifications are not supported here')
      return false
    }
    try {
      // Title and body only: no icon, no custom toast XML, no actions. The default sound and
      // timeout stay.
      const toast = deps.create({ title: content.title, body: content.body })
      // A click on a toast that was closed since (it can sit in the notification center) still
      // reaches its own handler; the caller decides what a stale click does.
      toast.on('click', () => onClick())
      toast.on('failed', (_event, error) => {
        deps.log(`CHECKFY: the notification could not be shown (${error})`)
      })
      toast.show()
      current = toast
      return true
    } catch {
      deps.log('CHECKFY: the notification could not be shown')
      return false
    }
  }

  return { show, closeCurrent }
}
