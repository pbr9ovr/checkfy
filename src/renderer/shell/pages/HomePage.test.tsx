import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COPY } from '../../../shared/copy'
import type { NavItem } from '../../../shared/nav'
import type { ShortcutState, ShortcutStatus } from '../../../shared/shortcuts'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_SHORTCUT_STATUS, installFakeBridge } from '../../test/fake-bridge'
import { HomePage } from './HomePage'

// The quick entries follow NAV_ITEMS. A case that needs a chosen list sets `navOverride`; every other
// case reads the real list, so none depends on which entries a later plan adds.
const navOverride = vi.hoisted(() => ({ items: null as readonly NavItem[] | null }))

vi.mock('../../../shared/nav', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/nav')>()
  return {
    ...actual,
    get NAV_ITEMS() {
      return navOverride.items ?? actual.NAV_ITEMS
    }
  }
})

afterEach(() => {
  navOverride.items = null
})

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

describe('HomePage', () => {
  it('shows CHECKFY, the tagline and the explanation', async () => {
    installFakeBridge()
    const { container } = render(<HomePage navigate={vi.fn()} />)
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
    const intro = container.querySelector('div.home-intro') as HTMLElement
    expect(within(intro).getByText(COPY.shell.tagline)).toHaveClass('home-tagline')
    expect(within(intro).getByText(COPY.home.explanation)).toHaveClass('home-explanation')
  })

  it("an active shortcut shows the hint 'Press Ctrl+Shift+F9 to check a claim on screen.'", async () => {
    installFakeBridge()
    render(<HomePage navigate={vi.fn()} />)

    const hint = await screen.findByText('Press Ctrl+Shift+F9 to check a claim on screen.')
    expect(hint).toHaveClass('home-shortcut')
    expect(hint).not.toHaveClass('home-shortcut-inactive')
    expect(screen.queryByText(COPY.home.shortcutInactive)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.home.openSettings })).not.toBeInTheDocument()
  })

  it.each<ShortcutState>(['off', 'failed'])(
    'a %s shortcut shows the inactive message and Open Settings, which navigates to settings, and no hint and no category label',
    async (state) => {
      installFakeBridge({ getShortcutStatus: () => Promise.resolve(statusWith(state)) })
      const navigate = vi.fn()
      const { container } = render(<HomePage navigate={navigate} />)

      const message = await screen.findByText(COPY.home.shortcutInactive)
      expect(message).toHaveClass('home-shortcut', 'home-shortcut-inactive')
      expect(message).toHaveAttribute('role', 'status')
      expect(screen.queryByText(COPY.home.shortcutHint)).not.toBeInTheDocument()
      expect(container.querySelector('.category-label')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: COPY.home.openSettings }))
      expect(navigate).toHaveBeenCalledTimes(1)
      expect(navigate).toHaveBeenCalledWith('settings')
    }
  )

  it('a rejected status read or a missing bridge shows neither line', async () => {
    const getShortcutStatus = vi.fn(() => Promise.reject(new Error('no status')))
    installFakeBridge({ getShortcutStatus })
    const rejected = render(<HomePage navigate={vi.fn()} />)
    await settle()
    expect(getShortcutStatus).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(COPY.home.shortcutHint)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.home.shortcutInactive)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    render(<HomePage navigate={vi.fn()} />)
    await settle()
    expect(screen.queryByText(COPY.home.shortcutHint)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.home.shortcutInactive)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
  })

  it('no quick entries section when no entry starts a check', async () => {
    navOverride.items = [
      { id: 'home', group: 'main', startsCheck: false },
      { id: 'settings', group: 'main', startsCheck: false },
      { id: 'about', group: 'bottom', startsCheck: false }
    ]
    installFakeBridge()
    const { container } = render(<HomePage navigate={vi.fn()} />)
    await settle()

    expect(container.querySelector('.home-entries')).toBeNull()
    expect(screen.queryByRole('heading', { name: COPY.home.startTitle })).not.toBeInTheDocument()
  })

  it('shows one quick entry for each entry that starts a check, and each opens its page', async () => {
    navOverride.items = [
      { id: 'home', group: 'main', startsCheck: false },
      { id: 'check-text', group: 'main', startsCheck: true },
      { id: 'screenshot', group: 'main', startsCheck: true },
      { id: 'settings', group: 'main', startsCheck: false },
      { id: 'about', group: 'bottom', startsCheck: false }
    ]
    installFakeBridge()
    const navigate = vi.fn()
    render(<HomePage navigate={navigate} />)
    await settle()

    const section = screen.getByRole('region', { name: COPY.home.startTitle })
    expect(screen.getByRole('heading', { level: 2, name: COPY.home.startTitle })).toBeInTheDocument()
    const entries = within(section).getAllByRole('button')
    expect(entries.map((entry) => entry.textContent)).toEqual([
      COPY.nav.labels['check-text'] + COPY.nav.hints['check-text'],
      COPY.nav.labels.screenshot + COPY.nav.hints.screenshot
    ])
    for (const entry of entries) expect(entry).toHaveClass('home-entry')
    expect(entries[0]!.querySelector('.home-entry-label')).toHaveTextContent(COPY.nav.labels['check-text'])
    expect(entries[0]!.querySelector('.home-entry-hint')).toHaveTextContent(COPY.nav.hints['check-text'])

    fireEvent.click(entries[1]!)
    expect(navigate).toHaveBeenCalledWith('screenshot')
  })

  it('shows a quick entry for Check Text, Check URL and Screenshot, in that order, each navigating to its page', async () => {
    installFakeBridge()
    const navigate = vi.fn()
    render(<HomePage navigate={navigate} />)
    await settle()

    const section = screen.getByRole('region', { name: COPY.home.startTitle })
    const entries = within(section).getAllByRole('button')
    expect(entries.map((entry) => entry.textContent)).toEqual([
      COPY.nav.labels['check-text'] + COPY.nav.hints['check-text'],
      COPY.nav.labels['check-url'] + COPY.nav.hints['check-url'],
      COPY.nav.labels.screenshot + COPY.nav.hints.screenshot
    ])

    fireEvent.click(entries[0]!)
    expect(navigate).toHaveBeenLastCalledWith('check-text')
    fireEvent.click(entries[1]!)
    expect(navigate).toHaveBeenLastCalledWith('check-url')
    fireEvent.click(entries[2]!)
    expect(navigate).toHaveBeenLastCalledWith('screenshot')
    expect(navigate).toHaveBeenCalledTimes(3)
  })

  it('has no banned wording', async () => {
    installFakeBridge()
    const { container } = render(<HomePage navigate={vi.fn()} />)
    await screen.findByText(COPY.home.shortcutHint)
    expectNoBannedWording(container)

    installFakeBridge({ getShortcutStatus: () => Promise.resolve(statusWith('failed')) })
    const inactive = render(<HomePage navigate={vi.fn()} />)
    await inactive.findByText(COPY.home.shortcutInactive)
    expectNoBannedWording(inactive.container)
  })
})
