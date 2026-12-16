import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COPY, fillCopy } from '../shared/copy'
import { NAV_ITEMS, type NavId } from '../shared/nav'
import { App } from './App'
import { expectNoBannedWording } from './test/assertions'
import { FAKE_CHECK_RESULT, installFakeBridge } from './test/fake-bridge'

afterEach(() => {
  location.hash = ''
})

function openEntry(id: NavId): void {
  const sidebar = screen.getByRole('navigation', { name: COPY.nav.label })
  fireEvent.click(within(sidebar).getByRole('button', { name: COPY.nav.labels[id] }))
}

describe('App', () => {
  it('renders the shell with the sidebar and Home', () => {
    installFakeBridge()
    render(<App />)
    expect(screen.getByRole('heading', { name: COPY.app.name })).toBeInTheDocument()
    expect(screen.getByText(COPY.shell.tagline)).toBeInTheDocument()
    const sidebar = screen.getByRole('navigation', { name: COPY.nav.label })
    expect(within(sidebar).getAllByRole('button').map((button) => button.textContent)).toEqual(
      NAV_ITEMS.map((item) => COPY.nav.labels[item.id])
    )
    expect(within(sidebar).getByRole('button', { name: COPY.nav.labels.home })).toHaveAttribute(
      'aria-current',
      'page'
    )
  })

  it('sets document.title', () => {
    installFakeBridge()
    render(<App />)
    expect(document.title).toBe(COPY.app.name)
  })

  it('About shows the version from the bridge', async () => {
    installFakeBridge({
      getAppInfo: () => Promise.resolve({ name: COPY.app.name, version: '1.2.3' })
    })
    render(<App />)
    openEntry('about')
    expect(
      await screen.findByText(fillCopy(COPY.shell.version, { version: '1.2.3' }))
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toBeInTheDocument()
  })

  it('About survives a rejected getAppInfo', async () => {
    const getAppInfo = vi.fn(() => Promise.reject(new Error('no info')))
    installFakeBridge({ getAppInfo })
    const { container } = render(<App />)
    openEntry('about')
    await waitFor(() => expect(getAppInfo).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toBeInTheDocument()
    expect(container.querySelector('.about-version')).toBeEmptyDOMElement()
    expect(screen.queryByText(/Version/)).not.toBeInTheDocument()
  })

  it('About shows no version without a bridge', async () => {
    const { container } = render(<App />)
    openEntry('about')
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toBeInTheDocument()
    expect(container.querySelector('.about-version')).toBeEmptyDOMElement()
  })

  it('unknown hash renders the shell, with Home open', () => {
    installFakeBridge()
    location.hash = '#nope'
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: COPY.app.name })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: COPY.nav.label })).toBeInTheDocument()
  })

  it('#capture renders the capture overlay', () => {
    installFakeBridge()
    location.hash = '#capture'
    render(<App />)
    expect(screen.getByRole('application', { name: COPY.capture.overlayLabel })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.app.name })).not.toBeInTheDocument()
  })

  it('#claim-review renders the claim review', () => {
    installFakeBridge()
    location.hash = '#claim-review'
    render(<App />)
    expect(screen.getByRole('heading', { name: COPY.claim.title })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.app.name })).not.toBeInTheDocument()
  })

  it('#analysis renders the analysis view', async () => {
    installFakeBridge({
      getResultState: () => Promise.resolve({ phase: 'finished', result: FAKE_CHECK_RESULT })
    })
    location.hash = '#analysis'
    render(<App />)
    expect(
      await screen.findByRole('heading', { name: COPY.result.analysisTitle })
    ).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.claim)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.app.name })).not.toBeInTheDocument()
  })

  it('#check-status renders the status view', async () => {
    installFakeBridge({ getResultState: () => Promise.resolve({ phase: 'idle' }) })
    location.hash = '#check-status'
    render(<App />)
    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.app.name })).not.toBeInTheDocument()
  })

  it('#result-popup renders the popup', async () => {
    installFakeBridge({
      getResultState: () => Promise.resolve({ phase: 'finished', result: FAKE_CHECK_RESULT })
    })
    location.hash = '#result-popup'
    render(<App />)
    expect(
      await screen.findByRole('heading', { name: COPY.category.label['leans-toward'] })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.popup.openAnalysis })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.app.name })).not.toBeInTheDocument()
  })

  it('the Settings entry shows the shortcut panel and the model panel', async () => {
    installFakeBridge()
    render(<App />)
    expect(screen.queryByRole('heading', { name: COPY.shortcuts.title })).not.toBeInTheDocument()
    openEntry('settings')
    expect(await screen.findByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
  })

  it('has no banned wording', async () => {
    installFakeBridge()
    const { container } = render(<App />)
    for (const { id } of NAV_ITEMS) {
      openEntry(id)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expectNoBannedWording(container)
    }
    openEntry('about')
    await screen.findByText(fillCopy(COPY.shell.version, { version: '0.0.0-test' }))
    expectNoBannedWording(container)
  })
})
