import { COPY, fillCopy } from '../../shared/copy'
import type { RegionCapturedHandler } from './capture-controller'

// The temporary hand-off: a native message box that names the pixel size and
// drops the image. Plan "Claim review and confirm" replaces it. The box itself
// is injected, so this module never loads Electron.

export type ShowMessageBox = (options: {
  type: 'info' | 'error'
  title: string
  message: string
  detail: string
  buttons: string[]
  noLink: true
}) => unknown

export function createCaptureMessages(showMessageBox: ShowMessageBox): {
  acknowledgeCapture: RegionCapturedHandler
  showCaptureError: () => void
  /** A capture that produced no claim to check: the existing no-text or unreadable message. */
  showCaptureNotice: (reason: 'empty' | 'failed') => void
} {
  /** The box is not awaited: the capture flow never waits on it. A rejection is logged, not left unhandled. */
  function show(options: Parameters<ShowMessageBox>[0]): void {
    Promise.resolve(showMessageBox(options)).catch((error: unknown) => {
      console.error('Showing the capture message failed', error)
    })
  }

  return {
    // Only the size is read: the capture is not kept, so the image goes nowhere.
    acknowledgeCapture(capture) {
      show({
        type: 'info',
        title: COPY.app.name,
        message: COPY.capture.ackTitle,
        detail: fillCopy(COPY.capture.ackDetail, { width: capture.width, height: capture.height }),
        buttons: [COPY.capture.ok],
        noLink: true
      })
    },
    showCaptureNotice(reason) {
      show({
        type: 'info',
        title: COPY.app.name,
        message: reason === 'empty' ? COPY.claim.noText : COPY.claim.unreadable,
        detail: '',
        buttons: [COPY.capture.ok],
        noLink: true
      })
    },
    showCaptureError() {
      show({
        type: 'error',
        title: COPY.app.name,
        message: COPY.capture.failedTitle,
        detail: COPY.capture.failedDetail,
        buttons: [COPY.capture.ok],
        noLink: true
      })
    }
  }
}
