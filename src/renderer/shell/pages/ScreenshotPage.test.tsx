import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY } from '../../../shared/copy'
import type { ShortcutState, ShortcutStatus } from '../../../shared/shortcuts'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_SHORTCUT_STATUS, installFakeBridge } from '../../test/fake-bridge'
import { ScreenshotPage } from './ScreenshotPage'

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function statusWith(primary: ShortcutState): ShortcutStatus {
  return {
    ...FAKE_SHORTCUT_STATUS,
    primary: {
      ...FAKE_SHORTCUT_STATUS.primary,
      state: primary,
      reason: primary === 'failed' ? 'in-use' : null
    }
  }
}

function startButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.screenshot.start }) as HTMLButtonElement
}

describe('ScreenshotPage', () => {
  it('shows the heading, the intro and Start screenshot', async () => {
    installFakeBridge()
    const { container } = render(<ScreenshotPage />)
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.screenshot })).toBeInTheDocument()
    expect(container.querySelector('.shell-page-screenshot')).not.toBeNull()
    expect(screen.getByText(COPY.screenshot.intro)).toHaveClass('screenshot-intro')
    expect(startButton()).toHaveClass('page-primary', 'screenshot-start')
    expect(startButton()).toBeEnabled()
    expect(container.querySelector('.screenshot-error')).toBeNull()
  })

  it('Start screenshot calls startCapture once and is disabled with Starting… until it settles', async () => {
    let release: () => void = () => undefined
    const startCapture = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    installFakeBridge({ startCapture })
    render(<ScreenshotPage />)
    await settle()

    fireEvent.click(startButton())
    expect(startCapture).toHaveBeenCalledTimes(1)
    const pending = screen.getByRole('button', { name: COPY.screenshot.starting })
    expect(pending).toBeDisabled()
    expect(screen.queryByRole('button', { name: COPY.screenshot.start })).not.toBeInTheDocument()

    fireEvent.click(pending)
    expect(startCapture).toHaveBeenCalledTimes(1)

    await act(async () => {
      release()
      await Promise.resolve()
    })
    expect(startButton()).toBeEnabled()
    expect(screen.queryByText(COPY.screenshot.starting)).not.toBeInTheDocument()
    expect(startCapture).toHaveBeenCalledTimes(1)
  })

  it('a rejection or a missing bridge shows the failed message and no category label', async () => {
    const startCapture = vi.fn(() => Promise.reject(new Error('no capture')))
    installFakeBridge({ startCapture })
    const rejected = render(<ScreenshotPage />)
    await settle()

    fireEvent.click(startButton())
    const alert = await screen.findByText(COPY.screenshot.failed)
    expect(alert).toHaveClass('screenshot-error')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(startCapture).toHaveBeenCalledTimes(1)
    expect(startButton()).toBeEnabled()
    expect(rejected.container.querySelector('.category-label')).toBeNull()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    const missing = render(<ScreenshotPage />)
    await settle()
    fireEvent.click(startButton())
    expect(await screen.findByText(COPY.screenshot.failed)).toHaveAttribute('role', 'alert')
    expect(startButton()).toBeEnabled()
    expect(missing.container.querySelector('.category-label')).toBeNull()
  })

  it('a new start clears the earlier failure', async () => {
    const answers = [() => Promise.reject(new Error('no capture')), () => Promise.resolve()]
    const startCapture = vi.fn(() => answers.shift()!())
    installFakeBridge({ startCapture })
    render(<ScreenshotPage />)
    await settle()

    fireEvent.click(startButton())
    await screen.findByText(COPY.screenshot.failed)

    fireEvent.click(startButton())
    expect(screen.queryByText(COPY.screenshot.failed)).not.toBeInTheDocument()
    await settle()
    expect(startCapture).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(COPY.screenshot.failed)).not.toBeInTheDocument()
  })

  it('the shortcut tip shows only when the shortcut is active', async () => {
    installFakeBridge()
    const active = render(<ScreenshotPage />)
    expect(await screen.findByText(COPY.screenshot.shortcutTip)).toHaveClass('screenshot-tip')
    active.unmount()

    for (const state of ['off', 'failed'] as const) {
      installFakeBridge({ getShortcutStatus: () => Promise.resolve(statusWith(state)) })
      const inactive = render(<ScreenshotPage />)
      await settle()
      expect(screen.queryByText(COPY.screenshot.shortcutTip), state).not.toBeInTheDocument()
      inactive.unmount()
    }

    installFakeBridge({ getShortcutStatus: () => Promise.reject(new Error('no status')) })
    const rejected = render(<ScreenshotPage />)
    await settle()
    expect(screen.queryByText(COPY.screenshot.shortcutTip)).not.toBeInTheDocument()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    render(<ScreenshotPage />)
    await settle()
    expect(screen.queryByText(COPY.screenshot.shortcutTip)).not.toBeInTheDocument()
    expect(startButton()).toBeEnabled()
  })

  it('has no banned wording', async () => {
    installFakeBridge({ startCapture: () => Promise.reject(new Error('no capture')) })
    const { container } = render(<ScreenshotPage />)
    await screen.findByText(COPY.screenshot.shortcutTip)
    expectNoBannedWording(container)

    fireEvent.click(startButton())
    expect(screen.getByText(COPY.screenshot.starting)).toBeInTheDocument()
    expectNoBannedWording(container)

    await screen.findByText(COPY.screenshot.failed)
    expectNoBannedWording(container)
  })
})
