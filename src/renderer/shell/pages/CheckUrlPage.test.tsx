import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CLAIM_MAX_LENGTH } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import {
  URL_CLAIM_FAILURES,
  URL_INPUT_MAX_LENGTH,
  type UrlClaimResult
} from '../../../shared/url-claim'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_URL_CLAIM_RESULT, installFakeBridge } from '../../test/fake-bridge'
import { CheckUrlPage } from './CheckUrlPage'

const ADDRESS = 'https://news.example.org/story'
const HEADLINE = 'City council approves new bike lanes downtown'

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function field(): HTMLInputElement {
  return screen.getByLabelText(COPY.url.label) as HTMLInputElement
}

function getButton(name: string = COPY.url.submit): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement
}

function type(value: string): void {
  fireEvent.change(field(), { target: { value } })
}

function found(headline: string, cut = false): UrlClaimResult {
  return { ok: true, headline, cut }
}

/** A `fetchUrlClaim` the test settles by hand, so the in-flight state can be read. */
function pendingFetch(): {
  fetchUrlClaim: ReturnType<typeof vi.fn<(url: string) => Promise<UrlClaimResult>>>
  answer(result: UrlClaimResult): Promise<void>
} {
  let release: (result: UrlClaimResult) => void = () => undefined
  const fetchUrlClaim = vi.fn<(url: string) => Promise<UrlClaimResult>>(
    () =>
      new Promise<UrlClaimResult>((resolve) => {
        release = resolve
      })
  )
  return {
    fetchUrlClaim,
    answer: async (result) => {
      release(result)
      await settle()
    }
  }
}

/** A `fetchUrlClaim` whose every call stays open until the test answers it, in any order. */
function heldFetches(): {
  fetchUrlClaim: ReturnType<typeof vi.fn<(url: string) => Promise<UrlClaimResult>>>
  answer(call: number, result: UrlClaimResult | Error): Promise<void>
} {
  const releases: Array<(result: UrlClaimResult | Error) => void> = []
  const fetchUrlClaim = vi.fn<(url: string) => Promise<UrlClaimResult>>(
    () =>
      new Promise<UrlClaimResult>((resolve, reject) => {
        releases.push((result) => (result instanceof Error ? reject(result) : resolve(result)))
      })
  )
  return {
    fetchUrlClaim,
    answer: async (call, result) => {
      releases[call]!(result)
      await settle()
    }
  }
}

function statusLine(container: HTMLElement): HTMLElement {
  return container.querySelector('.check-url-status') as HTMLElement
}

function errorLine(container: HTMLElement): HTMLElement {
  return container.querySelector('.check-url-error') as HTMLElement
}

describe('CheckUrlPage', () => {
  it('shows the intro, a labelled URL input limited to 2048 with spellcheck off, the note, and Get headline', () => {
    installFakeBridge()
    const { container } = render(<CheckUrlPage />)

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels['check-url'] })).toBeInTheDocument()
    expect(container.querySelector('.shell-page-check-url')).not.toBeNull()
    expect(screen.getByText(COPY.url.intro)).toHaveClass('check-url-intro')

    const form = container.querySelector('form.check-url-form') as HTMLFormElement
    expect(form).not.toBeNull()
    const input = field()
    expect(form).toContainElement(input)
    expect(input.tagName).toBe('INPUT')
    expect(input.id).toBe('check-url-input')
    expect(input).toHaveClass('check-url-input')
    expect(input).toHaveAttribute('type', 'url')
    expect(input).toHaveAttribute('inputmode', 'url')
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect(input.getAttribute('spellcheck')).toBe('false')
    expect(input.maxLength).toBe(URL_INPUT_MAX_LENGTH)
    expect(URL_INPUT_MAX_LENGTH).toBe(2048)
    expect(input).toHaveAttribute('placeholder', COPY.url.placeholder)
    expect(input).toHaveValue('')

    const note = screen.getByText(COPY.url.note)
    expect(note.tagName).toBe('P')
    expect(note.id).toBe('check-url-note')
    expect(note).toHaveClass('check-url-note')
    expect(input).toHaveAttribute('aria-describedby', 'check-url-note')
    expect(form).toContainElement(note)

    const button = getButton()
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toHaveClass('page-primary', 'check-url-get')
    expect(form).toContainElement(button)

    // Both live regions are always on the page, and empty until there is something to say.
    expect(statusLine(container)).toHaveAttribute('role', 'status')
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(errorLine(container)).toHaveAttribute('role', 'alert')
    expect(errorLine(container)).toBeEmptyDOMElement()
    expect(container.querySelector('.check-url-found')).toBeNull()
    expect(container.querySelector('.check-url-cut')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
  })

  it('Get headline is disabled for an empty or blank input', () => {
    installFakeBridge()
    render(<CheckUrlPage />)
    expect(getButton()).toBeDisabled()

    type('   \t ')
    expect(getButton()).toBeDisabled()

    type(ADDRESS)
    expect(getButton()).toBeEnabled()

    type('')
    expect(getButton()).toBeDisabled()
  })

  it('submitting sends the raw text once through fetchUrlClaim and shows Opening the page… disabled', async () => {
    const { fetchUrlClaim, answer } = pendingFetch()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    // The page passes the input on as it is and leaves the trimming and the checking to main. A URL
    // input drops surrounding blanks by itself, so the expected text is what the input holds; the
    // upper-case scheme and host and the blank inside the query show that the page rewrites nothing.
    const typed = '  HTTPS://News.Example.org/Story?q=a b  '
    type(typed)
    const raw = field().value
    expect(raw).toContain('HTTPS://News.Example.org/Story?q=a b')
    fireEvent.click(getButton())

    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
    expect(fetchUrlClaim).toHaveBeenCalledWith(raw)
    expect(statusLine(container)).toHaveTextContent(COPY.url.fetching)
    const pending = getButton(COPY.url.fetching)
    expect(pending).toBeDisabled()
    expect(pending).toHaveAttribute('type', 'submit')
    expect(screen.queryByRole('button', { name: COPY.url.submit })).not.toBeInTheDocument()

    await answer(found(HEADLINE))
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(getButton()).toBeEnabled()
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
  })

  it('a second submit while one is pending sends nothing', async () => {
    const { fetchUrlClaim, answer } = pendingFetch()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    const form = container.querySelector('form.check-url-form') as HTMLFormElement
    fireEvent.submit(form)
    expect(getButton(COPY.url.fetching)).toBeDisabled()

    fireEvent.submit(form)
    fireEvent.click(getButton(COPY.url.fetching))
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)

    await answer(found(HEADLINE))
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
  })

  it('two submits in the same tick, before React has re-rendered, send once', async () => {
    const { fetchUrlClaim, answer } = pendingFetch()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    const form = container.querySelector('form.check-url-form') as HTMLFormElement
    // One act: both handlers run against the same render, so only the ref gate can stop the second.
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)

    await answer(found(HEADLINE))
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
  })

  it('success shows the opened status and the headline as text; a cut shows the cut note with the limit', async () => {
    const answers: UrlClaimResult[] = [found(HEADLINE), found('a'.repeat(CLAIM_MAX_LENGTH), true)]
    const fetchUrlClaim = vi.fn((_url: string) => Promise.resolve(answers.shift() as UrlClaimResult))
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()

    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(statusLine(container)).toHaveAttribute('role', 'status')
    const figure = container.querySelector('figure.check-url-found') as HTMLElement
    expect(figure).not.toBeNull()
    expect(figure.querySelector('figcaption')).toHaveTextContent(COPY.url.headlineLabel)
    const headline = figure.querySelector('blockquote.check-url-headline')
    expect(headline).toHaveTextContent(HEADLINE)
    expect(container.querySelector('.check-url-cut')).toBeNull()
    expect(errorLine(container)).toBeEmptyDOMElement()

    // The address stays, so the user can ask again, and the button is ready.
    expect(field()).toHaveValue(ADDRESS)
    expect(getButton()).toBeEnabled()

    fireEvent.click(getButton())
    await settle()
    const cut = container.querySelector('p.check-url-cut') as HTMLElement
    expect(cut).toHaveTextContent(fillCopy(COPY.url.cutNote, { max: CLAIM_MAX_LENGTH }))
    expect(container.querySelector('.check-url-headline')).toHaveTextContent('a'.repeat(CLAIM_MAX_LENGTH))
    expect(fetchUrlClaim).toHaveBeenCalledTimes(2)
  })

  it.each(URL_CLAIM_FAILURES)('%s shows its sentence in the alert and no category label', async (reason) => {
    const fetchUrlClaim = vi.fn((_url: string) => Promise.resolve<UrlClaimResult>({ ok: false, reason }))
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()

    const alert = errorLine(container)
    expect(alert).toHaveAttribute('role', 'alert')
    expect(alert).toHaveTextContent(COPY.url.errors[reason])
    expect(alert.textContent).toBe(COPY.url.errors[reason])
    expect(container.querySelector('.category-label')).toBeNull()
    expect(container.querySelector('.check-url-found')).toBeNull()
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(field()).toHaveValue(ADDRESS)
    expect(getButton()).toBeEnabled()
    expectNoBannedWording(container)
  })

  it('a rejection or a missing bridge shows the failed message', async () => {
    const fetchUrlClaim = vi.fn((_url: string) => Promise.reject<UrlClaimResult>(new Error('no fetch')))
    installFakeBridge({ fetchUrlClaim })
    const rejected = render(<CheckUrlPage />)
    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()
    expect(errorLine(rejected.container)).toHaveTextContent(COPY.url.failed)
    expect(errorLine(rejected.container).textContent).toBe(COPY.url.failed)
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
    expect(statusLine(rejected.container)).toBeEmptyDOMElement()
    expect(getButton()).toBeEnabled()
    rejected.unmount()

    // An answer whose reason this page does not know is not shown as a sentence of its own.
    installFakeBridge({
      fetchUrlClaim: () => Promise.resolve({ ok: false, reason: 'unheard-of' } as unknown as UrlClaimResult)
    })
    const unknown = render(<CheckUrlPage />)
    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()
    expect(errorLine(unknown.container).textContent).toBe(COPY.url.failed)
    unknown.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    const missing = render(<CheckUrlPage />)
    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()
    expect(errorLine(missing.container).textContent).toBe(COPY.url.failed)
    expect(field()).toHaveValue(ADDRESS)
    expect(getButton()).toBeEnabled()
  })

  it('typing clears the status, the error and the headline', async () => {
    const answers: UrlClaimResult[] = [found(HEADLINE), { ok: false, reason: 'timeout' }]
    const fetchUrlClaim = vi.fn((_url: string) => Promise.resolve(answers.shift() as UrlClaimResult))
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()
    expect(container.querySelector('.check-url-found')).not.toBeNull()
    type(`${ADDRESS}/more`)
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(container.querySelector('.check-url-found')).toBeNull()
    expect(container.querySelector('.check-url-cut')).toBeNull()
    expect(field()).toHaveValue(`${ADDRESS}/more`)

    fireEvent.click(getButton())
    await settle()
    expect(errorLine(container)).toHaveTextContent(COPY.url.errors.timeout)
    type(`${ADDRESS}/again`)
    expect(errorLine(container)).toBeEmptyDOMElement()
    expect(statusLine(container)).toBeEmptyDOMElement()
  })

  it('a headline holding <b>x</b> is shown as text, not markup', async () => {
    installFakeBridge({ fetchUrlClaim: () => Promise.resolve(found('<b>x</b> & <img src=x onerror=alert(1)>')) })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()

    const headline = container.querySelector('blockquote.check-url-headline') as HTMLElement
    expect(headline.textContent).toBe('<b>x</b> & <img src=x onerror=alert(1)>')
    expect(headline.children).toHaveLength(0)
    expect(container.querySelector('b, img')).toBeNull()
  })

  it('an answer for an address the user has since replaced shows nothing, and the page is ready for the new one', async () => {
    const { fetchUrlClaim, answer } = heldFetches()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    expect(statusLine(container)).toHaveTextContent(COPY.url.fetching)

    type('https://other.example.org/')
    // The old request still runs in main, but the page no longer says it is opening this address.
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(getButton()).toBeEnabled()

    await answer(0, found(HEADLINE, true))
    expect(container.querySelector('.check-url-found')).toBeNull()
    expect(container.querySelector('.check-url-cut')).toBeNull()
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(errorLine(container)).toBeEmptyDOMElement()
    expect(getButton()).toBeEnabled()
  })

  it.each([
    ['a failure', { ok: false, reason: 'timeout' } as UrlClaimResult],
    ['a rejection', new Error('no fetch')]
  ])('%s for a replaced address shows no error under the new one', async (_name, outcome) => {
    const { fetchUrlClaim, answer } = heldFetches()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    type('https://other.example.org/')

    await answer(0, outcome)
    expect(errorLine(container)).toBeEmptyDOMElement()
    expect(statusLine(container)).toBeEmptyDOMElement()
    expect(getButton()).toBeEnabled()
  })

  it('a new submit after typing asks again, and only its own answer is shown, whichever arrives first', async () => {
    const { fetchUrlClaim, answer } = heldFetches()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    type('https://other.example.org/')
    fireEvent.click(getButton())
    expect(fetchUrlClaim).toHaveBeenCalledTimes(2)
    expect(fetchUrlClaim).toHaveBeenNthCalledWith(2, 'https://other.example.org/')
    expect(statusLine(container)).toHaveTextContent(COPY.url.fetching)

    // The second answer comes first, then the first one is let in late: it must not replace the shown headline.
    await answer(1, found('Headline of the other page'))
    expect(container.querySelector('.check-url-headline')).toHaveTextContent('Headline of the other page')
    await answer(0, found(HEADLINE))
    expect(container.querySelector('.check-url-headline')).toHaveTextContent('Headline of the other page')
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)

    // The first answer arrives first this time and is dropped; the pending status stays for the second.
    type('https://third.example.org/')
    fireEvent.click(getButton())
    type('https://fourth.example.org/')
    fireEvent.click(getButton())
    await answer(2, { ok: false, reason: 'cancelled' })
    expect(errorLine(container)).toBeEmptyDOMElement()
    expect(statusLine(container)).toHaveTextContent(COPY.url.fetching)
    expect(getButton(COPY.url.fetching)).toBeDisabled()
    await answer(3, found('Headline of the fourth page'))
    expect(container.querySelector('.check-url-headline')).toHaveTextContent('Headline of the fourth page')
  })

  it('never calls confirmClaim or reviewTextClaim', async () => {
    const confirmClaim = vi.fn(() => Promise.resolve({ ok: true as const }))
    const reviewTextClaim = vi.fn(() => Promise.resolve({ ok: true as const }))
    const fetchUrlClaim = vi.fn((_url: string) => Promise.resolve(FAKE_URL_CLAIM_RESULT))
    installFakeBridge({ confirmClaim, reviewTextClaim, fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)

    type(ADDRESS)
    fireEvent.click(getButton())
    await settle()
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(fetchUrlClaim).toHaveBeenCalledTimes(1)
    expect(confirmClaim).not.toHaveBeenCalled()
    expect(reviewTextClaim).not.toHaveBeenCalled()
  })

  it("the form does not use the browser's own validation (noValidate)", () => {
    installFakeBridge()
    const { container } = render(<CheckUrlPage />)
    const form = container.querySelector('form.check-url-form') as HTMLFormElement
    expect(form.noValidate).toBe(true)
    expect(form).toHaveAttribute('novalidate')
  })

  it('has no banned wording in every state', async () => {
    const { fetchUrlClaim, answer } = pendingFetch()
    installFakeBridge({ fetchUrlClaim })
    const { container } = render(<CheckUrlPage />)
    expectNoBannedWording(container)

    type(ADDRESS)
    expectNoBannedWording(container)

    fireEvent.submit(container.querySelector('form') as HTMLFormElement)
    expect(statusLine(container)).toHaveTextContent(COPY.url.fetching)
    expectNoBannedWording(container)

    await answer(found(HEADLINE, true))
    expect(statusLine(container)).toHaveTextContent(COPY.url.opened)
    expect(container.querySelector('.check-url-cut')).not.toBeNull()
    expectNoBannedWording(container)

    for (const reason of URL_CLAIM_FAILURES) {
      installFakeBridge({ fetchUrlClaim: () => Promise.resolve({ ok: false, reason }) })
      fireEvent.click(getButton())
      await settle()
      expect(errorLine(container)).toHaveTextContent(COPY.url.errors[reason])
      expectNoBannedWording(container)
    }

    installFakeBridge({ fetchUrlClaim: () => Promise.reject(new Error('no fetch')) })
    fireEvent.click(getButton())
    await settle()
    expect(errorLine(container)).toHaveTextContent(COPY.url.failed)
    expectNoBannedWording(container)
  })
})
