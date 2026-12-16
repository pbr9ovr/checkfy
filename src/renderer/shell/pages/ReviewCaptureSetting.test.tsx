import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY } from '../../../shared/copy'
import type { EditableSettings } from '../../../shared/settings'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_EDITABLE_SETTINGS, installFakeBridge } from '../../test/fake-bridge'
import { ReviewCaptureSetting } from './ReviewCaptureSetting'

const OFF: EditableSettings = { reviewCaptureBeforeSending: false, historyEnabled: true }

function toggle(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: COPY.settings.reviewToggle }) as HTMLInputElement
}

async function renderLoaded(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge(overrides)
  const view = render(<ReviewCaptureSetting />)
  await waitFor(() => expect(toggle()).toBeEnabled())
  return { bridge, ...view }
}

describe('ReviewCaptureSetting', () => {
  it('loads the toggle checked by default and labels it Review capture before sending', async () => {
    const getSettings = vi.fn(() => Promise.resolve(FAKE_EDITABLE_SETTINGS))
    const { container } = await renderLoaded({ getSettings })

    expect(getSettings).toHaveBeenCalledTimes(1)
    const section = container.querySelector('section.settings-section') as HTMLElement
    expect(section).not.toBeNull()
    expect(screen.getByRole('region', { name: COPY.settings.reviewTitle })).toBe(section)
    expect(screen.getByRole('heading', { level: 2, name: COPY.settings.reviewTitle })).toBeInTheDocument()
    expect(toggle()).toBeChecked()
    expect(toggle()).toHaveClass('review-capture-toggle')
    expect(toggle().closest('label')).toHaveTextContent(COPY.settings.reviewToggle)
    expect(screen.getByText(COPY.settings.reviewNote)).toHaveClass('review-capture-note')
    expect(toggle()).toHaveAccessibleDescription(COPY.settings.reviewNote)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the stored value when the review is off', async () => {
    await renderLoaded({ getSettings: () => Promise.resolve(OFF) })
    expect(toggle()).not.toBeChecked()
  })

  it('keeps the toggle disabled until the settings arrive', async () => {
    let release: (settings: EditableSettings) => void = () => undefined
    const getSettings = vi.fn(
      () =>
        new Promise<EditableSettings>((resolve) => {
          release = resolve
        })
    )
    installFakeBridge({ getSettings })
    render(<ReviewCaptureSetting />)
    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(1))

    expect(toggle()).toBeDisabled()
    await act(async () => {
      release(FAKE_EDITABLE_SETTINGS)
    })
    expect(toggle()).toBeEnabled()
    expect(toggle()).toBeChecked()
  })

  it('unchecking calls updateSettings({ reviewCaptureBeforeSending: false }) once, shows Saving… disabled, then the returned value', async () => {
    let resolveUpdate: (settings: EditableSettings) => void = () => undefined
    const updateSettings = vi.fn(
      () =>
        new Promise<EditableSettings>((resolve) => {
          resolveUpdate = resolve
        })
    )
    await renderLoaded({ updateSettings })
    expect(screen.queryByText(COPY.settings.saving)).not.toBeInTheDocument()

    fireEvent.click(toggle())

    // The bridge is called from the handler itself, not a microtask later.
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenCalledWith({ reviewCaptureBeforeSending: false })
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.settings.saving)
    expect(toggle()).toBeDisabled()
    // The value only moves when main answers.
    expect(toggle()).toBeChecked()

    await act(async () => {
      resolveUpdate(OFF)
    })
    expect(screen.queryByText(COPY.settings.saving)).not.toBeInTheDocument()
    expect(toggle()).not.toBeChecked()
    expect(toggle()).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(updateSettings).toHaveBeenCalledTimes(1)
  })

  it('checking it again sends true', async () => {
    const updateSettings = vi.fn((patch: Partial<EditableSettings>) =>
      Promise.resolve({ ...OFF, ...patch })
    )
    await renderLoaded({ getSettings: () => Promise.resolve(OFF), updateSettings })

    fireEvent.click(toggle())

    await waitFor(() => expect(toggle()).toBeChecked())
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenCalledWith({ reviewCaptureBeforeSending: true })
  })

  it('a rejected update keeps the previous value and shows the save failure', async () => {
    const updateSettings = vi.fn(() => Promise.reject(new Error('ipc down')))
    await renderLoaded({ updateSettings })

    fireEvent.click(toggle())

    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.saveFailed)
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(toggle()).toBeChecked()
    expect(toggle()).toBeEnabled()
    expect(screen.queryByText(COPY.settings.saving)).not.toBeInTheDocument()

    // A later success clears the failure.
    updateSettings.mockImplementation(() => Promise.resolve(OFF) as never)
    fireEvent.click(toggle())
    await waitFor(() => expect(toggle()).not.toBeChecked())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a synchronous throw from the bridge is a save failure too', async () => {
    const updateSettings = vi.fn(() => {
      throw new Error('no bridge')
    })
    await renderLoaded({ updateSettings })

    fireEvent.click(toggle())

    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.saveFailed)
    expect(toggle()).toBeChecked()
    expect(toggle()).toBeEnabled()
  })

  it('a rejected load or a missing bridge shows the load failure and no checkbox', async () => {
    const getSettings = vi.fn(() => Promise.reject(new Error('no settings')))
    installFakeBridge({ getSettings })
    const rejected = render(<ReviewCaptureSetting />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.loadFailed)
    expect(getSettings).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: COPY.settings.reviewTitle })).toBeInTheDocument()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    render(<ReviewCaptureSetting />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.loadFailed)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('an update that answers after the page is gone changes nothing and does not throw', async () => {
    let resolveUpdate: (settings: EditableSettings) => void = () => undefined
    const updateSettings = vi.fn(
      () =>
        new Promise<EditableSettings>((resolve) => {
          resolveUpdate = resolve
        })
    )
    const { unmount } = await renderLoaded({ updateSettings })
    fireEvent.click(toggle())
    expect(updateSettings).toHaveBeenCalledTimes(1)

    unmount()
    await act(async () => {
      resolveUpdate(OFF)
    })
  })

  it('has no banned wording', async () => {
    const { container, unmount } = await renderLoaded()
    expectNoBannedWording(container)
    unmount()

    const failed = await renderLoaded({ updateSettings: () => Promise.reject(new Error('down')) })
    fireEvent.click(toggle())
    await screen.findByRole('alert')
    expectNoBannedWording(failed.container)
  })
})
