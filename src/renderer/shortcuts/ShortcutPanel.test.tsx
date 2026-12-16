import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY, fillCopy } from '../../shared/copy'
import type {
  ShortcutBindingStatus,
  ShortcutFailureReason,
  ShortcutPreferences,
  ShortcutStatus
} from '../../shared/shortcuts'
import { expectNoBannedWording } from '../test/assertions'
import { FAKE_SHORTCUT_STATUS, installFakeBridge } from '../test/fake-bridge'
import { ShortcutPanel } from './ShortcutPanel'

function failed(
  binding: ShortcutBindingStatus,
  reason: ShortcutFailureReason
): ShortcutBindingStatus {
  return { ...binding, requested: true, state: 'failed', reason }
}

function withPrimaryFailed(reason: ShortcutFailureReason): ShortcutStatus {
  return { ...FAKE_SHORTCUT_STATUS, primary: failed(FAKE_SHORTCUT_STATUS.primary, reason) }
}

function withPrintScreenFailed(reason: ShortcutFailureReason): ShortcutStatus {
  return { ...FAKE_SHORTCUT_STATUS, printScreen: failed(FAKE_SHORTCUT_STATUS.printScreen, reason) }
}

const printScreenCheckbox = (): HTMLElement =>
  screen.getByRole('checkbox', { name: COPY.shortcuts.printScreenToggle })

async function renderPanel(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge(overrides)
  const view = render(<ShortcutPanel />)
  await screen.findByRole('checkbox', { name: COPY.shortcuts.printScreenToggle })
  return { bridge, ...view }
}

describe('ShortcutPanel', () => {
  it('shows Ctrl+Shift+F9 Ready and Print Screen unchecked', async () => {
    await renderPanel()
    expect(screen.getByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.shortcuts.howTo)).toBeInTheDocument()
    expect(screen.getByText(COPY.shortcuts.primaryLabel)).toBeInTheDocument()
    expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(1)
    expect(printScreenCheckbox()).not.toBeChecked()
    // Print Screen was not asked for, so its row carries no state at all.
    expect(screen.queryByText(COPY.shortcuts.stateOff)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.shortcuts.retry })).not.toBeInTheDocument()
  })

  it('unchecking Print Screen applies { printScreen: false } and leaves its row without a state', async () => {
    const requestedAndActive: ShortcutStatus = {
      ...FAKE_SHORTCUT_STATUS,
      printScreen: { ...FAKE_SHORTCUT_STATUS.printScreen, requested: true, state: 'active', reason: null }
    }
    const applyShortcuts = vi.fn((prefs: ShortcutPreferences) =>
      Promise.resolve<ShortcutStatus>({
        ...FAKE_SHORTCUT_STATUS,
        printScreen: {
          ...FAKE_SHORTCUT_STATUS.printScreen,
          requested: prefs.printScreen,
          state: prefs.printScreen ? 'active' : 'off'
        }
      })
    )
    await renderPanel({ getShortcutStatus: () => Promise.resolve(requestedAndActive), applyShortcuts })
    expect(printScreenCheckbox()).toBeChecked()
    expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(2)

    fireEvent.click(printScreenCheckbox())

    await waitFor(() => expect(printScreenCheckbox()).not.toBeChecked())
    expect(applyShortcuts).toHaveBeenCalledWith({ printScreen: false })
    expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(1)
    expect(screen.queryByText(COPY.shortcuts.stateOff)).not.toBeInTheDocument()
  })

  it('shows the Off state of a binding that was asked for and is not running', async () => {
    await renderPanel({
      getShortcutStatus: () =>
        Promise.resolve({
          ...FAKE_SHORTCUT_STATUS,
          printScreen: { ...FAKE_SHORTCUT_STATUS.printScreen, requested: true, state: 'off', reason: null }
        })
    })
    expect(screen.getByText(COPY.shortcuts.stateOff)).toBeInTheDocument()
  })

  it('renders only the title and the how-to text until the status arrives', () => {
    installFakeBridge({ getShortcutStatus: () => new Promise<ShortcutStatus>(() => undefined) })
    render(<ShortcutPanel />)
    expect(screen.getByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.shortcuts.howTo)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.shortcuts.stateActive)).not.toBeInTheDocument()
  })

  it('survives a missing bridge and a rejected getShortcutStatus', async () => {
    const { unmount } = render(<ShortcutPanel />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    unmount()

    const getShortcutStatus = vi.fn(() => Promise.reject(new Error('no status')))
    installFakeBridge({ getShortcutStatus })
    render(<ShortcutPanel />)
    await waitFor(() => expect(getShortcutStatus).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('Ctrl+Shift+F9 in use shows an alert with failedInUse and a Try again button, and no Ready', async () => {
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('in-use'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      fillCopy(COPY.shortcuts.failedInUse, { shortcut: COPY.shortcuts.primaryLabel })
    )
    expect(screen.getByRole('button', { name: COPY.shortcuts.retry })).toBeEnabled()
    expect(screen.queryByText(COPY.shortcuts.stateActive)).not.toBeInTheDocument()
  })

  it('checking Print Screen calls applyShortcuts({ printScreen: true }) and shows Ready on success', async () => {
    const applyShortcuts = vi.fn((prefs: ShortcutPreferences) =>
      Promise.resolve<ShortcutStatus>({
        ...FAKE_SHORTCUT_STATUS,
        printScreen: {
          ...FAKE_SHORTCUT_STATUS.printScreen,
          requested: prefs.printScreen,
          state: 'active'
        }
      })
    )
    await renderPanel({ applyShortcuts })
    fireEvent.click(printScreenCheckbox())
    await waitFor(() => expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(2))
    expect(applyShortcuts).toHaveBeenCalledTimes(1)
    expect(applyShortcuts).toHaveBeenCalledWith({ printScreen: true })
    expect(printScreenCheckbox()).toBeChecked()
    expect(printScreenCheckbox()).toBeEnabled()
  })

  it('Print Screen in use shows the alert, keeps the box checked and never shows Ready for it', async () => {
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrintScreenFailed('in-use'))
    })
    expect(printScreenCheckbox()).toBeChecked()
    expect(screen.getByRole('alert')).toHaveTextContent(
      fillCopy(COPY.shortcuts.failedInUse, { shortcut: COPY.shortcuts.printScreenLabel })
    )
    // Only the primary row is Ready.
    expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(1)
    expect(screen.getByRole('button', { name: COPY.shortcuts.retry })).toBeInTheDocument()
  })

  it('Windows setting on shows failedWindowsSetting', async () => {
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrintScreenFailed('windows-setting'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent(COPY.shortcuts.failedWindowsSetting)
    expect(screen.getAllByText(COPY.shortcuts.stateActive)).toHaveLength(1)
  })

  it('register error shows failedError', async () => {
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('error'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      fillCopy(COPY.shortcuts.failedError, { shortcut: COPY.shortcuts.primaryLabel })
    )
    expect(screen.queryByText(COPY.shortcuts.stateActive)).not.toBeInTheDocument()
  })

  it('Try again re-applies the current preference', async () => {
    const applyShortcuts = vi.fn(() => Promise.resolve(FAKE_SHORTCUT_STATUS))
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrintScreenFailed('in-use')),
      applyShortcuts
    })
    fireEvent.click(screen.getByRole('button', { name: COPY.shortcuts.retry }))
    await waitFor(() => expect(applyShortcuts).toHaveBeenCalledWith({ printScreen: true }))
    // The returned status replaces the failed one: the alert and the button are gone.
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: COPY.shortcuts.retry })).not.toBeInTheDocument()
  })

  it('Try again with Print Screen off applies { printScreen: false }', async () => {
    const applyShortcuts = vi.fn(() => Promise.resolve(FAKE_SHORTCUT_STATUS))
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('in-use')),
      applyShortcuts
    })
    fireEvent.click(screen.getByRole('button', { name: COPY.shortcuts.retry }))
    await waitFor(() => expect(applyShortcuts).toHaveBeenCalledWith({ printScreen: false }))
  })

  it('controls are disabled and Applying… is shown while applying', async () => {
    let resolveApply: (status: ShortcutStatus) => void = () => undefined
    const applyShortcuts = vi.fn(
      () =>
        new Promise<ShortcutStatus>((resolve) => {
          resolveApply = resolve
        })
    )
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('in-use')),
      applyShortcuts
    })
    expect(screen.queryByText(COPY.shortcuts.applying)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: COPY.shortcuts.retry }))

    expect(await screen.findByText(COPY.shortcuts.applying)).toBeInTheDocument()
    expect(printScreenCheckbox()).toBeDisabled()
    expect(screen.getByRole('button', { name: COPY.shortcuts.retry })).toBeDisabled()

    await act(async () => {
      resolveApply(FAKE_SHORTCUT_STATUS)
    })
    expect(screen.queryByText(COPY.shortcuts.applying)).not.toBeInTheDocument()
    expect(printScreenCheckbox()).toBeEnabled()
  })

  it('a rejected apply keeps the previous status', async () => {
    const applyShortcuts = vi.fn(() => Promise.reject(new Error('ipc down')))
    await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('in-use')),
      applyShortcuts
    })
    fireEvent.click(screen.getByRole('button', { name: COPY.shortcuts.retry }))
    await waitFor(() => expect(applyShortcuts).toHaveBeenCalled())
    await waitFor(() => expect(printScreenCheckbox()).toBeEnabled())
    expect(screen.queryByText(COPY.shortcuts.applying)).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      fillCopy(COPY.shortcuts.failedInUse, { shortcut: COPY.shortcuts.primaryLabel })
    )
    expect(screen.getByRole('button', { name: COPY.shortcuts.retry })).toBeEnabled()
    expect(screen.queryByText(COPY.shortcuts.stateActive)).not.toBeInTheDocument()
  })

  it('has no banned wording in every state', async () => {
    const active = await renderPanel()
    expectNoBannedWording(active.container)
    active.unmount()

    const inUse = await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrimaryFailed('in-use'))
    })
    expectNoBannedWording(inUse.container)
    inUse.unmount()

    const windowsSetting = await renderPanel({
      getShortcutStatus: () => Promise.resolve(withPrintScreenFailed('windows-setting'))
    })
    expectNoBannedWording(windowsSetting.container)
  })
})
