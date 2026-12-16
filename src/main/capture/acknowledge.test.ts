import { describe, expect, it, vi } from 'vitest'
import { findBannedWording } from '../../../scripts/checks/wording-rules'
import { COPY, fillCopy } from '../../shared/copy'
import { createCaptureMessages } from './acknowledge'

const capture = { png: Uint8Array.of(1, 2, 3), width: 640, height: 120 }

describe('capture messages', () => {
  it('acknowledgeCapture shows an info box with the pixel size', () => {
    const showMessageBox = vi.fn()

    const result = createCaptureMessages(showMessageBox).acknowledgeCapture(capture)

    expect(result).toBeUndefined()
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(showMessageBox).toHaveBeenCalledWith({
      type: 'info',
      title: COPY.app.name,
      message: COPY.capture.ackTitle,
      detail: fillCopy(COPY.capture.ackDetail, { width: 640, height: 120 }),
      buttons: [COPY.capture.ok],
      noLink: true
    })
  })

  it('acknowledgeCapture does not wait for the box and logs a rejected one', async () => {
    const failure = new Error('box failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const showMessageBox = vi.fn(() => Promise.reject(failure))

    expect(createCaptureMessages(showMessageBox).acknowledgeCapture(capture)).toBeUndefined()
    await new Promise((resolve) => setImmediate(resolve))

    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure)
    consoleError.mockRestore()
  })

  it('showCaptureError shows the failure copy', () => {
    const showMessageBox = vi.fn()

    createCaptureMessages(showMessageBox).showCaptureError()

    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(showMessageBox).toHaveBeenCalledWith({
      type: 'error',
      title: COPY.app.name,
      message: COPY.capture.failedTitle,
      detail: COPY.capture.failedDetail,
      buttons: [COPY.capture.ok],
      noLink: true
    })
  })

  it('message texts contain no banned wording', () => {
    const showMessageBox = vi.fn()
    const messages = createCaptureMessages(showMessageBox)

    messages.acknowledgeCapture(capture)
    messages.showCaptureError()

    const texts = showMessageBox.mock.calls.flatMap(([options]) => [
      options.title,
      options.message,
      options.detail,
      ...options.buttons
    ])
    expect(texts).toHaveLength(8)
    for (const text of texts) expect(findBannedWording(text)).toEqual([])
  })
})
