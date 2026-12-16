import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY, fillCopy } from '../../../shared/copy'
import { expectNoBannedWording } from '../../test/assertions'
import { installFakeBridge } from '../../test/fake-bridge'
import { AboutPage } from './AboutPage'

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('AboutPage', () => {
  it('shows the description, the privacy line and the version from the bridge', async () => {
    installFakeBridge({
      getAppInfo: () => Promise.resolve({ name: COPY.app.name, version: '1.2.3' })
    })
    const { container } = render(<AboutPage />)

    expect(
      await screen.findByText(fillCopy(COPY.shell.version, { version: '1.2.3' }))
    ).toHaveClass('about-version')
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toBeInTheDocument()
    expect(screen.getByText(COPY.shell.tagline)).toHaveClass('about-tagline')
    expect(screen.getByText(COPY.about.description)).toHaveClass('about-description')
    expect(screen.getByText(COPY.about.privacy)).toHaveClass('about-privacy')
    expect(container.querySelector('.shell-page-about')).not.toBeNull()
  })

  it('a rejected getAppInfo or a missing bridge leaves the version empty and the page intact', async () => {
    const getAppInfo = vi.fn(() => Promise.reject(new Error('no info')))
    installFakeBridge({ getAppInfo })
    const rejected = render(<AboutPage />)
    await settle()
    expect(getAppInfo).toHaveBeenCalledTimes(1)
    expect(rejected.container.querySelector('.about-version')).toBeEmptyDOMElement()
    expect(screen.queryByText(/Version/)).not.toBeInTheDocument()
    expect(screen.getByText(COPY.about.description)).toBeInTheDocument()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    const missing = render(<AboutPage />)
    await settle()
    expect(missing.container.querySelector('.about-version')).toBeEmptyDOMElement()
    expect(screen.getByText(COPY.about.privacy)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.about })).toBeInTheDocument()
  })

  it('the privacy line says Check URL opens the pasted page without cookies', () => {
    installFakeBridge()
    render(<AboutPage />)

    const privacy = screen.getByText(COPY.about.privacy)
    expect(privacy).toHaveClass('about-privacy')
    expect(privacy).toHaveTextContent(
      'Check URL opens the page you paste from this computer, without cookies or sign-in details, only to read its headline.'
    )
    // The earlier sentences stay: claim text is sent only after a confirm.
    expect(privacy).toHaveTextContent('Only the confirmed claim text is sent')
  })

  it('has no banned wording', async () => {
    installFakeBridge()
    const { container } = render(<AboutPage />)
    await screen.findByText(fillCopy(COPY.shell.version, { version: '0.0.0-test' }))
    expectNoBannedWording(container)
  })
})
