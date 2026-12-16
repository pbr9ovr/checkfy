import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { extractClaim } from './claim-extraction'
import { UrlFetchError } from './fetch-error'
import { fetchPage } from './page-fetch'
import type { PageHop } from './page-transport'
import {
  createSmokePageTransport,
  SMOKE_URL_ARTICLE,
  SMOKE_URL_HEADLINE,
  SMOKE_URL_MOVED
} from './url-smoke'

function hopTo(address: string): PageHop {
  return { url: new URL(address), signal: new AbortController().signal, maxBytes: 4 * 1024 * 1024 }
}

async function reasonOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    if (error instanceof UrlFetchError) return error.reason
    throw error
  }
  throw new Error('expected a UrlFetchError, but the call resolved')
}

describe('the smoke page transport', () => {
  it('names the three smoke values', () => {
    expect(SMOKE_URL_ARTICLE).toBe('https://news.checkfy.test/article')
    expect(SMOKE_URL_MOVED).toBe('https://news.checkfy.test/moved')
    expect(SMOKE_URL_HEADLINE).toBe('City council approves new bike lanes downtown')
  })

  it('the article page gives SMOKE_URL_HEADLINE through fetchPage and extractClaim', async () => {
    const page = await fetchPage(SMOKE_URL_ARTICLE, { transport: createSmokePageTransport() })

    expect(page.finalUrl).toBe(SMOKE_URL_ARTICLE)
    // `og:title` wins over the title, the first heading and the script that sets the document title.
    expect(page.html).toContain('<title>Other title | Checkfy Smoke News</title>')
    expect(page.html).toContain('<h1>Front page</h1>')
    expect(page.html).toMatch(/<script>[\s\S]*document\.title[\s\S]*<\/script>/)
    expect(extractClaim(page.html, 'headline')).toEqual({ ok: true, text: SMOKE_URL_HEADLINE, cut: false })
  })

  it('answers the article as an HTML page with a Uint8Array body', async () => {
    const response = await createSmokePageTransport()(hopTo(SMOKE_URL_ARTICLE))

    expect(response.status).toBe(200)
    expect(response.contentType).toBe('text/html; charset=utf-8')
    expect(response.location).toBeNull()
    expect(response.contentEncoding).toBeNull()
    expect(response.body).toBeInstanceOf(Uint8Array)
    expect(response.body.length).toBeGreaterThan(0)
  })

  it('answers the moved page with a 302 to the link-local metadata address', async () => {
    const response = await createSmokePageTransport()(hopTo(SMOKE_URL_MOVED))

    expect(response.status).toBe(302)
    expect(response.location).toBe('http://169.254.169.254/latest/meta-data/')
    expect(response.body.length).toBe(0)
  })

  it('the moved page is blocked-address through fetchPage', async () => {
    const hops: string[] = []
    const transport = createSmokePageTransport()

    const reason = await reasonOf(() =>
      fetchPage(SMOKE_URL_MOVED, {
        transport: (hop) => {
          hops.push(hop.url.href)
          return transport(hop)
        }
      })
    )

    expect(reason).toBe('blocked-address')
    // The redirect target was refused before the transport saw it.
    expect(hops).toEqual([SMOKE_URL_MOVED])
  })

  it.each([
    'https://news.checkfy.test/other',
    'https://news.checkfy.test/article?x=1',
    'https://other.checkfy.test/article',
    'http://news.checkfy.test/article'
  ])('any other URL is not-found: %s', async (address) => {
    await expect(createSmokePageTransport()(hopTo(address))).rejects.toMatchObject({
      name: 'UrlFetchError',
      reason: 'not-found'
    })
    expect(await reasonOf(() => fetchPage(address, { transport: createSmokePageTransport() }))).toBe('not-found')
  })

  it('keeps the real address checks: a private address is refused before the transport is called', async () => {
    let called = false
    const reason = await reasonOf(() =>
      fetchPage('http://127.0.0.1:8080/article', {
        transport: (hop) => {
          called = true
          return createSmokePageTransport()(hop)
        }
      })
    )

    expect(reason).toBe('blocked-address')
    expect(called).toBe(false)
  })

  it('it imports no network module: source text check', () => {
    const source = readFileSync(fileURLToPath(new URL('./url-smoke.ts', import.meta.url)), 'utf8')
    const specifiers = Array.from(source.matchAll(/\bfrom\s*(['"])([^'"\n]*)\1/g), (match) => match[2])

    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) {
      expect(specifier, `import of ${specifier}`).toMatch(/^\.{1,2}\//)
    }
    for (const word of ['node:', 'electron', 'http', 'https', 'net', 'tls', 'dgram', 'dns', 'fetch(', 'process.env']) {
      const importsIt = specifiers.some((specifier) => specifier === word || specifier === `node:${word}`)
      expect(importsIt, `imports ${word}`).toBe(false)
    }
    expect(source).not.toContain('fetch(')
    expect(source).not.toContain('process.env')
    expect(source).not.toContain('node:')
    expect(source).not.toContain('electron')
  })
})
