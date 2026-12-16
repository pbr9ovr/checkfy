import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY } from '../../../shared/copy'
import type { HistoryActionResult } from '../../../shared/history'
import type { EditableSettings } from '../../../shared/settings'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_EDITABLE_SETTINGS, installFakeBridge } from '../../test/fake-bridge'
import { HistorySetting } from './HistorySetting'

const OFF: EditableSettings = { reviewCaptureBeforeSending: true, historyEnabled: false }

function toggle(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: COPY.history.toggle }) as HTMLInputElement
}

function clearAll(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.history.clearAll }) as HTMLButtonElement
}

function confirmButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.history.clearConfirm }) as HTMLButtonElement
}

function cancelButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.history.clearCancel }) as HTMLButtonElement
}

function question(): HTMLElement {
  return screen.getByText(COPY.history.clearQuestion)
}

async function renderLoaded(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge(overrides)
  const view = render(<HistorySetting />)
  await waitFor(() => expect(toggle()).toBeEnabled())
  return { bridge, ...view }
}

/** A clearHistory whose answer the test releases by hand. */
function deferredClear() {
  let release: (result: HistoryActionResult) => void = () => undefined
  const clearHistory = vi.fn(
    () =>
      new Promise<HistoryActionResult>((resolve) => {
        release = resolve
      })
  )
  return { clearHistory, release: (result: HistoryActionResult) => release(result) }
}

describe('HistorySetting', () => {
  it('loads the toggle checked by default, labelled Save checks in History and described by the note', async () => {
    const getSettings = vi.fn(() => Promise.resolve(FAKE_EDITABLE_SETTINGS))
    const { container } = await renderLoaded({ getSettings })

    expect(getSettings).toHaveBeenCalledTimes(1)
    const section = container.querySelector('section.settings-section.history-setting') as HTMLElement
    expect(section).not.toBeNull()
    expect(section).toHaveAttribute('aria-labelledby', 'history-setting-title')
    expect(screen.getByRole('region', { name: COPY.history.settingsTitle })).toBe(section)
    const heading = screen.getByRole('heading', { level: 2, name: COPY.history.settingsTitle })
    expect(heading).toHaveAttribute('id', 'history-setting-title')
    expect(toggle()).toBeChecked()
    expect(toggle()).toHaveClass('history-toggle')
    expect(toggle().closest('label')).toHaveTextContent(COPY.history.toggle)
    const note = screen.getByText(COPY.history.settingsNote)
    expect(note).toHaveAttribute('id', 'history-setting-note')
    expect(note).toHaveClass('history-setting-note')
    expect(toggle()).toHaveAttribute('aria-describedby', 'history-setting-note')
    expect(toggle()).toHaveAccessibleDescription(COPY.history.settingsNote)
    expect(clearAll()).toHaveClass('page-secondary', 'history-clear')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.history.clearQuestion)).not.toBeInTheDocument()
    // The block holds no category label.
    expect(container.querySelector('.category-label')).toBeNull()
  })

  it('shows the stored value when History is off', async () => {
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
    render(<HistorySetting />)
    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(1))

    expect(toggle()).toBeDisabled()
    expect(toggle()).not.toBeChecked()
    await act(async () => {
      release(FAKE_EDITABLE_SETTINGS)
    })
    expect(toggle()).toBeEnabled()
    expect(toggle()).toBeChecked()
  })

  it('unchecking calls updateSettings({ historyEnabled: false }) once, shows Saving… disabled, then the returned value', async () => {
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
    expect(updateSettings).toHaveBeenCalledWith({ historyEnabled: false })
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
    expect(updateSettings).toHaveBeenCalledWith({ historyEnabled: true })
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

  it('a rejected load or a missing bridge shows the load failure and no checkbox, and Clear all still works', async () => {
    const getSettings = vi.fn(() => Promise.reject(new Error('no settings')))
    const clearHistory = vi.fn(() => Promise.resolve({ ok: true } as const))
    installFakeBridge({ getSettings, clearHistory })
    const rejected = render(<HistorySetting />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.loadFailed)
    expect(getSettings).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: COPY.history.settingsTitle })).toBeInTheDocument()
    // The note says what History saves, so it stays without the toggle.
    expect(screen.getByText(COPY.history.settingsNote)).toBeInTheDocument()

    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    expect(clearHistory).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.history.cleared)
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    render(<HistorySetting />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.settings.loadFailed)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByText(COPY.history.settingsNote)).toBeInTheDocument()

    // With no bridge the clear fails in its own words, and the load failure stays.
    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    expect(await screen.findByText(COPY.history.clearFailed)).toHaveAttribute('role', 'alert')
    expect(screen.getByText(COPY.settings.loadFailed)).toBeInTheDocument()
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

  it('Clear all asks first: Cancel and Escape send nothing and put focus back on Clear all', async () => {
    const clearHistory = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderLoaded({ clearHistory })
    expect(clearAll()).toHaveTextContent(COPY.history.clearAll)

    fireEvent.click(clearAll())

    expect(question()).toHaveClass('history-clear-question')
    expect(confirmButton()).toHaveClass('page-primary', 'history-clear-confirm')
    expect(cancelButton()).toHaveClass('page-secondary', 'history-clear-cancel')
    expect(cancelButton()).toHaveFocus()
    expect(screen.queryByRole('button', { name: COPY.history.clearAll })).not.toBeInTheDocument()
    expect(clearHistory).not.toHaveBeenCalled()

    fireEvent.click(cancelButton())
    expect(screen.queryByText(COPY.history.clearQuestion)).not.toBeInTheDocument()
    expect(clearAll()).toHaveFocus()
    expect(clearHistory).not.toHaveBeenCalled()

    // Escape closes it from the question or from either button.
    for (const target of [question, confirmButton, cancelButton]) {
      fireEvent.click(clearAll())
      expect(cancelButton()).toHaveFocus()
      fireEvent.keyDown(target(), { key: 'Escape' })
      expect(screen.queryByText(COPY.history.clearQuestion)).not.toBeInTheDocument()
      expect(clearAll()).toHaveFocus()
    }

    // Another key does not close it.
    fireEvent.click(clearAll())
    fireEvent.keyDown(cancelButton(), { key: 'Enter' })
    expect(question()).toBeInTheDocument()

    expect(clearHistory).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('Delete all calls clearHistory once, disables both buttons while it runs, then says History is empty', async () => {
    const { clearHistory, release } = deferredClear()
    await renderLoaded({ clearHistory })
    fireEvent.click(clearAll())

    fireEvent.click(confirmButton())

    // The bridge is called from the handler itself, not a microtask later.
    expect(clearHistory).toHaveBeenCalledTimes(1)
    expect(confirmButton()).toBeDisabled()
    expect(cancelButton()).toBeDisabled()
    // A second click, or Escape, while it runs changes nothing.
    fireEvent.click(confirmButton())
    fireEvent.keyDown(question(), { key: 'Escape' })
    expect(clearHistory).toHaveBeenCalledTimes(1)
    expect(question()).toBeInTheDocument()

    await act(async () => {
      release({ ok: true })
    })

    expect(screen.queryByText(COPY.history.clearQuestion)).not.toBeInTheDocument()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(COPY.history.cleared)
    expect(clearAll()).toBeEnabled()
    expect(clearAll()).toHaveFocus()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(clearHistory).toHaveBeenCalledTimes(1)

    // Asking again drops the old answer.
    fireEvent.click(clearAll())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('a refused or rejected clear shows the clear failure', async () => {
    const clearHistory = vi.fn((): Promise<HistoryActionResult> => Promise.resolve({ ok: false, reason: 'failed' }))
    await renderLoaded({ clearHistory })

    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    const refused = await screen.findByRole('alert')
    expect(refused).toHaveTextContent(COPY.history.clearFailed)
    expect(refused).toHaveClass('history-clear-failure')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.history.cleared)).not.toBeInTheDocument()
    // The question is closed and the person can ask again.
    expect(screen.queryByText(COPY.history.clearQuestion)).not.toBeInTheDocument()
    expect(clearAll()).toBeEnabled()
    expect(clearAll()).toHaveFocus()
    // The toggle is unaffected.
    expect(toggle()).toBeEnabled()
    expect(toggle()).toBeChecked()

    clearHistory.mockImplementation(() => Promise.reject(new Error('ipc down')))
    fireEvent.click(clearAll())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(confirmButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.history.clearFailed)
    expect(clearHistory).toHaveBeenCalledTimes(2)

    clearHistory.mockImplementation(() => {
      throw new Error('no bridge')
    })
    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.history.clearFailed)
    expect(clearHistory).toHaveBeenCalledTimes(3)

    // A later success replaces the failure.
    clearHistory.mockImplementation(() => Promise.resolve({ ok: true }))
    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.history.cleared)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a clear that answers after the page is gone changes nothing and does not throw', async () => {
    const { clearHistory, release } = deferredClear()
    const { unmount } = await renderLoaded({ clearHistory })
    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    expect(clearHistory).toHaveBeenCalledTimes(1)

    unmount()
    await act(async () => {
      release({ ok: true })
    })
  })

  it('has no banned wording in every state', async () => {
    const { clearHistory, release } = deferredClear()
    const { container, unmount } = await renderLoaded({ clearHistory })
    expectNoBannedWording(container)

    fireEvent.click(clearAll())
    expectNoBannedWording(container)
    fireEvent.click(confirmButton())
    expectNoBannedWording(container)
    await act(async () => {
      release({ ok: false, reason: 'failed' })
    })
    await screen.findByText(COPY.history.clearFailed)
    expectNoBannedWording(container)
    clearHistory.mockImplementation(() => Promise.resolve({ ok: true }) as never)
    fireEvent.click(clearAll())
    fireEvent.click(confirmButton())
    await screen.findByText(COPY.history.cleared)
    expectNoBannedWording(container)
    unmount()

    const failed = await renderLoaded({ updateSettings: () => Promise.reject(new Error('down')) })
    fireEvent.click(toggle())
    await screen.findByText(COPY.settings.saveFailed)
    expectNoBannedWording(failed.container)
    failed.unmount()

    installFakeBridge({ getSettings: () => Promise.reject(new Error('down')) })
    const loadFailed = render(<HistorySetting />)
    await screen.findByText(COPY.settings.loadFailed)
    expectNoBannedWording(loadFailed.container)
  })
})
