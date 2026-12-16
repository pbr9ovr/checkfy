import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COPY, fillCopy } from '../shared/copy'
import { App } from './App'
import { expectNoBannedWording } from './test/assertions'
import { FAKE_CHECK_RESULT, installFakeBridge } from './test/fake-bridge'

afterEach(() => {
  location.hash = ''
})

describe('App', () => {
  it('renders the shell with COPY text', () => {
    installFakeBridge()
    render(<App />)
    expect(screen.getByRole('heading', { name: COPY.app.name })).toBeInTheDocument()
    expect(screen.getByText(COPY.shell.tagline)).toBeInTheDocument()
  })

  it('sets document.title', () => {
    installFakeBridge()
    render(<App />)
    expect(document.title).toBe(COPY.app.name)
  })

  it('shows the version from the bridge', async () => {
    installFakeBridge({
      getAppInfo: () => Promise.resolve({ name: COPY.app.name, version: '1.2.3' })
    })
    render(<App />)
    expect(
      await screen.findByText(fillCopy(COPY.shell.version, { version: '1.2.3' }))
    ).toBeInTheDocument()
  })

  it('survives a rejected getAppInfo', async () => {
    const getAppInfo = vi.fn(() => Promise.reject(new Error('no info')))
    installFakeBridge({ getAppInfo })
    const { container } = render(<App />)
    await waitFor(() => expect(getAppInfo).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { name: COPY.app.name })).toBeInTheDocument()
    expect(container.querySelector('footer')).toBeEmptyDOMElement()
    expect(screen.queryByText(/Version/)).not.toBeInTheDocument()
  })

  it('leaves the footer empty when the bridge is missing', async () => {
    const { container } = render(<App />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { name: COPY.app.name })).toBeInTheDocument()
    expect(container.querySelector('footer')).toBeEmptyDOMElement()
  })

  it('unknown hash renders the shell', () => {
    installFakeBridge()
    location.hash = '#nope'
    render(<App />)
    expect(screen.getByRole('heading', { name: COPY.app.name })).toBeInTheDocument()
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

  it('the shell shows the shortcut panel', async () => {
    installFakeBridge()
    render(<App />)
    expect(await screen.findByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
  })

  it('the shell shows the model panel', async () => {
    installFakeBridge()
    render(<App />)
    expect(await screen.findByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
  })

  it('has no banned wording', async () => {
    installFakeBridge()
    const { container } = render(<App />)
    await screen.findByText(fillCopy(COPY.shell.version, { version: '0.0.0-test' }))
    expectNoBannedWording(container)
  })
})
