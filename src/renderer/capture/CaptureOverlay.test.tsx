import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubmitRegionResult } from '../../shared/capture'
import { COPY } from '../../shared/copy'
import { expectNoBannedWording } from '../test/assertions'
import { installFakeBridge } from '../test/fake-bridge'
import { CaptureOverlay } from './CaptureOverlay'

const FRAME_OK = { ok: true, frame: { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } } as const

// jsdom has no URL.createObjectURL / revokeObjectURL: put stubs on the URL class and restore it after.
type UrlStatics = { createObjectURL?: unknown; revokeObjectURL?: unknown }
const urlStatics = URL as unknown as UrlStatics
const originalCreate = urlStatics.createObjectURL
const originalRevoke = urlStatics.revokeObjectURL
let createObjectURL: ReturnType<typeof vi.fn>
let revokeObjectURL: ReturnType<typeof vi.fn>

beforeEach(() => {
  createObjectURL = vi.fn(() => 'blob:frame')
  revokeObjectURL = vi.fn()
  urlStatics.createObjectURL = createObjectURL
  urlStatics.revokeObjectURL = revokeObjectURL
})

afterEach(() => {
  urlStatics.createObjectURL = originalCreate
  urlStatics.revokeObjectURL = originalRevoke
})

function overlayRoot(): HTMLElement {
  return screen.getByRole('application', { name: COPY.capture.overlayLabel })
}

function frameImage(container: HTMLElement): HTMLImageElement | null {
  return container.querySelector<HTMLImageElement>('img.capture-frame')
}

function drag(
  root: HTMLElement,
  from: { x: number; y: number },
  to: { x: number; y: number }
): void {
  fireEvent.mouseDown(root, { clientX: from.x, clientY: from.y })
  fireEvent.mouseMove(root, { clientX: to.x, clientY: to.y })
  fireEvent.mouseUp(root, { clientX: to.x, clientY: to.y })
}

async function renderWithFrame(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge({
    getCaptureFrame: () => Promise.resolve(FRAME_OK),
    ...overrides
  })
  const view = render(<CaptureOverlay />)
  await waitFor(() => expect(frameImage(view.container)).not.toBeNull())
  return { bridge, ...view }
}

describe('CaptureOverlay', () => {
  it('shows the frozen frame from getCaptureFrame', async () => {
    const { container } = await renderWithFrame()
    expect(frameImage(container)).toHaveAttribute('src', 'blob:frame')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/jpeg')
    expect(blob.size).toBe(FRAME_OK.frame.jpeg.length)
  })

  it('labels the overlay and shows the hint from COPY', async () => {
    await renderWithFrame()
    expect(overlayRoot()).toBeInTheDocument()
    expect(screen.getByText(COPY.capture.overlayHint)).toBeInTheDocument()
  })

  it('renders no frame image when there is no session', async () => {
    const getCaptureFrame = vi.fn(() => Promise.resolve({ ok: false, reason: 'no-session' } as const))
    installFakeBridge({ getCaptureFrame })
    const { container } = render(<CaptureOverlay />)
    await waitFor(() => expect(getCaptureFrame).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(frameImage(container)).toBeNull()
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(overlayRoot()).toBeInTheDocument()
  })

  it('survives a rejected getCaptureFrame and a missing bridge', async () => {
    const getCaptureFrame = vi.fn(() => Promise.reject(new Error('gone')))
    installFakeBridge({ getCaptureFrame })
    const first = render(<CaptureOverlay />)
    await waitFor(() => expect(getCaptureFrame).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(frameImage(first.container)).toBeNull()
    first.unmount()

    delete (window as { checkfy?: unknown }).checkfy
    const second = render(<CaptureOverlay />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(frameImage(second.container)).toBeNull()
    expect(overlayRoot()).toBeInTheDocument()
  })

  it('a drag submits the selection with the viewport size', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    drag(overlayRoot(), { x: 100, y: 120 }, { x: 300, y: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(1)
    expect(submitRegion).toHaveBeenCalledWith({
      x: 100,
      y: 120,
      width: 200,
      height: 100,
      viewportWidth: 1024,
      viewportHeight: 768
    })
  })

  it('an upward-left drag is normalized', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    drag(overlayRoot(), { x: 300, y: 220 }, { x: 100, y: 120 })
    expect(submitRegion).toHaveBeenCalledWith({
      x: 100,
      y: 120,
      width: 200,
      height: 100,
      viewportWidth: 1024,
      viewportHeight: 768
    })
  })

  it('a drag past the viewport is clamped to it', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    drag(overlayRoot(), { x: 900, y: 700 }, { x: 1500, y: 900 })
    expect(submitRegion).toHaveBeenCalledWith({
      x: 900,
      y: 700,
      width: 124,
      height: 68,
      viewportWidth: 1024,
      viewportHeight: 768
    })
  })

  it('the selection box follows the drag and shows the un-dimmed frame', async () => {
    await renderWithFrame()
    expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument()

    fireEvent.mouseDown(overlayRoot(), { clientX: 100, clientY: 120 })
    fireEvent.mouseMove(overlayRoot(), { clientX: 300, clientY: 220 })

    const box = screen.getByTestId('capture-selection')
    expect(box.style.left).toBe('100px')
    expect(box.style.top).toBe('120px')
    expect(box.style.width).toBe('200px')
    expect(box.style.height).toBe('100px')
    expect(box.style.backgroundImage).toContain('blob:frame')
    expect(box.style.backgroundSize).toBe('1024px 768px')
    expect(box.style.backgroundPosition).toBe('-100px -120px')

    fireEvent.mouseMove(overlayRoot(), { clientX: 50, clientY: 20 })
    expect(box.style.left).toBe('50px')
    expect(box.style.top).toBe('20px')
    expect(box.style.width).toBe('50px')
    expect(box.style.height).toBe('100px')
  })

  it('a click or tiny drag submits nothing and clears the selection', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    fireEvent.mouseDown(root, { clientX: 100, clientY: 100 })
    fireEvent.mouseUp(root, { clientX: 100, clientY: 100 })
    drag(root, { x: 100, y: 100 }, { x: 103, y: 104 })
    drag(root, { x: 100, y: 100 }, { x: 400, y: 103 })

    expect(submitRegion).not.toHaveBeenCalled()
    expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument()
  })

  it('ignores a right-button press and prevents the context menu', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    fireEvent.mouseDown(root, { button: 2, clientX: 100, clientY: 100 })
    expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument()
    drag(root, { x: 100, y: 100 }, { x: 300, y: 300 })
    expect(submitRegion).toHaveBeenCalledTimes(1)

    expect(fireEvent.contextMenu(root)).toBe(false)
  })

  it('a right-button release during a drag submits nothing; the left release still does', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    fireEvent.mouseDown(root, { clientX: 100, clientY: 120 })
    fireEvent.mouseMove(root, { clientX: 300, clientY: 220 })
    fireEvent.mouseUp(root, { button: 2, clientX: 300, clientY: 220 })

    expect(submitRegion).not.toHaveBeenCalled()
    expect(screen.getByTestId('capture-selection')).toBeInTheDocument()

    fireEvent.mouseUp(root, { clientX: 300, clientY: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(1)
  })

  it('Escape calls cancelCapture and removes its listener on unmount', async () => {
    const cancelCapture = vi.fn(() => Promise.resolve())
    const { unmount } = await renderWithFrame({ cancelCapture })
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(cancelCapture).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(cancelCapture).toHaveBeenCalledTimes(1)

    unmount()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(cancelCapture).toHaveBeenCalledTimes(1)
  })

  it('survives a rejected cancelCapture', async () => {
    const cancelCapture = vi.fn(() => Promise.reject(new Error('closed')))
    await renderWithFrame({ cancelCapture })
    fireEvent.keyDown(window, { key: 'Escape' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(cancelCapture).toHaveBeenCalledTimes(1)
    expect(overlayRoot()).toBeInTheDocument()
  })

  it('a too-small result resets the selection and accepts a new drag', async () => {
    const submitRegion = vi.fn(() =>
      Promise.resolve({ ok: false, reason: 'too-small' } as SubmitRegionResult)
    )
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    drag(root, { x: 100, y: 120 }, { x: 300, y: 220 })
    await waitFor(() => expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument())

    drag(root, { x: 10, y: 20 }, { x: 110, y: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(2)
    expect(submitRegion).toHaveBeenLastCalledWith({
      x: 10,
      y: 20,
      width: 100,
      height: 200,
      viewportWidth: 1024,
      viewportHeight: 768
    })
  })

  it('a rejected submitRegion resets the selection and accepts a new drag', async () => {
    const submitRegion = vi.fn(() => Promise.reject(new Error('main is gone')))
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    drag(root, { x: 100, y: 120 }, { x: 300, y: 220 })
    await waitFor(() => expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument())

    drag(root, { x: 10, y: 20 }, { x: 110, y: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(2)
  })

  it('input is ignored while a submit is pending', async () => {
    let resolveSubmit: (result: SubmitRegionResult) => void = () => {}
    const submitRegion = vi.fn(
      () =>
        new Promise<SubmitRegionResult>((resolve) => {
          resolveSubmit = resolve
        })
    )
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    drag(root, { x: 100, y: 120 }, { x: 300, y: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(1)

    // A second drag, and a second mouseup of the first, neither start nor submit anything.
    drag(root, { x: 400, y: 400 }, { x: 700, y: 600 })
    fireEvent.mouseUp(root, { clientX: 300, clientY: 220 })
    expect(submitRegion).toHaveBeenCalledTimes(1)
    const box = screen.getByTestId('capture-selection')
    expect(box.style.left).toBe('100px')
    expect(box.style.width).toBe('200px')

    await act(async () => {
      resolveSubmit({ ok: false, reason: 'no-session' })
    })
    expect(screen.queryByTestId('capture-selection')).not.toBeInTheDocument()

    drag(root, { x: 400, y: 400 }, { x: 700, y: 600 })
    expect(submitRegion).toHaveBeenCalledTimes(2)
  })

  it('keeps the selection once main accepts it', async () => {
    const submitRegion = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderWithFrame({ submitRegion })
    const root = overlayRoot()

    drag(root, { x: 100, y: 120 }, { x: 300, y: 220 })
    await act(async () => {
      await Promise.resolve()
    })
    drag(root, { x: 400, y: 400 }, { x: 700, y: 600 })
    expect(submitRegion).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('capture-selection').style.left).toBe('100px')
  })

  it('revokes the blob URL on unmount', async () => {
    const { unmount } = await renderWithFrame()
    expect(revokeObjectURL).not.toHaveBeenCalled()
    unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:frame')
  })

  it('creates no blob URL when it unmounts before the frame arrives', async () => {
    let resolveFrame: (result: typeof FRAME_OK) => void = () => {}
    const getCaptureFrame = vi.fn(
      () =>
        new Promise<typeof FRAME_OK>((resolve) => {
          resolveFrame = resolve
        })
    )
    installFakeBridge({ getCaptureFrame })
    const { unmount } = render(<CaptureOverlay />)
    await waitFor(() => expect(getCaptureFrame).toHaveBeenCalled())
    unmount()
    await act(async () => {
      resolveFrame(FRAME_OK)
      await Promise.resolve()
    })
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('has no banned wording', async () => {
    const { container } = await renderWithFrame()
    fireEvent.mouseDown(overlayRoot(), { clientX: 100, clientY: 120 })
    fireEvent.mouseMove(overlayRoot(), { clientX: 300, clientY: 220 })
    expectNoBannedWording(container)
  })
})
