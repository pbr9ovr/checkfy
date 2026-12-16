import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { COPY } from '../../shared/copy'
import { NAV_ITEMS, navTitle, type NavId } from '../../shared/nav'
import { expectNoBannedWording } from '../test/assertions'
import { installFakeBridge } from '../test/fake-bridge'
import { Shell } from './Shell'

const IDS: NavId[] = NAV_ITEMS.map((item) => item.id)

/** Lets the bridge calls the open page makes on mount answer, so the page is in its settled state. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function sidebar(): HTMLElement {
  return screen.getByRole('navigation', { name: COPY.nav.label })
}

function choose(id: NavId): void {
  fireEvent.click(within(sidebar()).getByRole('button', { name: COPY.nav.labels[id] }))
}

describe('Shell', () => {
  it('the sidebar lists the entries in order, the main group then the bottom group', async () => {
    installFakeBridge()
    const { container } = render(<Shell />)
    await settle()

    const labels = within(sidebar())
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(NAV_ITEMS.map((item) => COPY.nav.labels[item.id]))

    const lists = container.querySelectorAll('nav.sidebar > ul.sidebar-list')
    expect(lists).toHaveLength(2)
    expect(lists[0]).toHaveClass('sidebar-main')
    expect(lists[1]).toHaveClass('sidebar-bottom')
    const idsIn = (list: Element): string[] =>
      [...list.querySelectorAll('button')].map((button) => button.textContent ?? '')
    expect(idsIn(lists[0]!)).toEqual(
      NAV_ITEMS.filter((item) => item.group === 'main').map((item) => COPY.nav.labels[item.id])
    )
    expect(idsIn(lists[1]!)).toEqual(
      NAV_ITEMS.filter((item) => item.group === 'bottom').map((item) => COPY.nav.labels[item.id])
    )
  })

  it('Home is open at first, with aria-current, and nothing takes focus', async () => {
    installFakeBridge()
    render(<Shell />)
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
    const current = within(sidebar())
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-current') === 'page')
    expect(current.map((button) => button.textContent)).toEqual([COPY.nav.labels.home])
    expect(document.body).toHaveFocus()
  })

  it.each(IDS)('the %s entry opens a page whose heading is its title and marks itself current', async (id) => {
    installFakeBridge()
    render(<Shell />)
    choose(id)
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: navTitle(id) })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const current = within(sidebar())
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-current') === 'page')
    expect(current.map((button) => button.textContent)).toEqual([COPY.nav.labels[id]])
    expect(document.querySelector('.shell-page')).toHaveClass(`shell-page-${id}`)
  })

  it('choosing an entry moves focus to the page heading', async () => {
    installFakeBridge()
    render(<Shell />)
    await settle()
    expect(document.body).toHaveFocus()

    choose('settings')
    await settle()
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.settings })).toHaveFocus()

    choose('about')
    await settle()
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toHaveFocus()

    choose('home')
    await settle()
    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toHaveFocus()
  })

  it('choosing the open entry again keeps the page and takes no focus', async () => {
    installFakeBridge()
    render(<Shell />)
    await settle()

    choose('home')
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })

  it('Open Settings on Home opens the Settings page', async () => {
    installFakeBridge({
      getShortcutStatus: () =>
        Promise.resolve({
          primary: {
            key: 'primary',
            accelerator: 'Control+Shift+F9',
            requested: true,
            state: 'failed',
            reason: 'in-use'
          },
          printScreen: {
            key: 'print-screen',
            accelerator: 'PrintScreen',
            requested: false,
            state: 'off',
            reason: null
          }
        })
    })
    render(<Shell />)
    await settle()

    fireEvent.click(screen.getByRole('button', { name: COPY.home.openSettings }))
    await settle()

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.settings })).toHaveFocus()
    const current = within(sidebar())
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-current') === 'page')
    expect(current.map((button) => button.textContent)).toEqual([COPY.nav.labels.settings])
  })

  it('the in-progress strip sits above every page', async () => {
    installFakeBridge({
      getResultState: () =>
        Promise.resolve({
          phase: 'checking',
          started: {
            checkId: 'check-1',
            claim: 'Water boils at 100 degrees Celsius at sea level.',
            source: 'text',
            startedAt: '2026-01-01T00:00:00.000Z'
          },
          stage: 'searching'
        })
    })
    const { container } = render(<Shell />)
    for (const id of IDS) {
      choose(id)
      await settle()

      const main = container.querySelector('main.shell-main') as HTMLElement
      expect(main.children[0], id).toHaveClass('activity')
      expect(main.children[1], id).toHaveClass('shell-page', `shell-page-${id}`)
      expect(main.children).toHaveLength(2)
      expect(within(main.children[0] as HTMLElement).getByText(COPY.result.checkingTitle)).toBeInTheDocument()
      expect(within(main.children[0] as HTMLElement).getByRole('button', { name: COPY.check.progress.cancel })).toBeEnabled()
    }
  })

  it('the strip is an empty live region while no check runs', async () => {
    installFakeBridge()
    const { container } = render(<Shell />)
    await settle()

    const strip = container.querySelector('main.shell-main > .activity') as HTMLElement
    expect(strip).toHaveAttribute('aria-live', 'polite')
    expect(strip).toBeEmptyDOMElement()
  })

  it('no page says coming soon', async () => {
    installFakeBridge()
    render(<Shell />)
    for (const id of IDS) {
      choose(id)
      await settle()
      expect(document.body.textContent ?? '', id).not.toMatch(/coming soon/i)
    }
  })

  it('the sidebar brand is not a heading', async () => {
    installFakeBridge()
    const { container } = render(<Shell />)
    await settle()

    const brand = container.querySelector('.sidebar-brand')
    expect(brand).not.toBeNull()
    expect(brand).toHaveTextContent(COPY.app.name)
    expect(within(brand as HTMLElement).queryByRole('heading')).toBeNull()
    expect(brand?.querySelector('.sidebar-mark')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getAllByRole('heading', { name: COPY.app.name })).toHaveLength(1)
  })

  it('has no banned wording on any page', async () => {
    installFakeBridge()
    const { container } = render(<Shell />)
    for (const id of IDS) {
      choose(id)
      await settle()
      expectNoBannedWording(container)
    }
  })
})
