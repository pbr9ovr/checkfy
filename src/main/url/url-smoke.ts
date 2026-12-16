import { UrlFetchError } from './fetch-error'
import type { HopResponse, PageHop, PageTransport } from './page-transport'

// The page transport of a smoke run. It holds two fixed pages on a reserved `.test` name and answers
// from memory: it never resolves a name and never opens a socket, so a smoke run keeps the real
// address and URL checks of the page fetch and needs no loopback exception. The `.test` top-level
// domain is reserved, so these names can never be real hosts. This module holds types, shared values
// and `UrlFetchError` only: the smoke spec imports it, so it must stay free of Node network modules.

export const SMOKE_URL_ARTICLE = 'https://news.checkfy.test/article'

/** Answers a redirect to a link-local address, which the page fetch must refuse on its own. */
export const SMOKE_URL_MOVED = 'https://news.checkfy.test/moved'

export const SMOKE_URL_HEADLINE = 'City council approves new bike lanes downtown'

const MOVED_TO = 'http://169.254.169.254/latest/meta-data/'

// A page with four competing headline candidates. `og:title` must win, and the script must not run.
const ARTICLE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta property="og:title" content="${SMOKE_URL_HEADLINE}">
<title>Other title | Checkfy Smoke News</title>
<script>document.title = 'Title set by a script'</script>
</head>
<body>
<h1>Front page</h1>
<p>Smoke page body.</p>
</body>
</html>
`

function articleResponse(): HopResponse {
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    location: null,
    contentEncoding: null,
    body: new TextEncoder().encode(ARTICLE_HTML)
  }
}

function movedResponse(): HopResponse {
  return { status: 302, contentType: null, location: MOVED_TO, contentEncoding: null, body: new Uint8Array(0) }
}

export function createSmokePageTransport(): PageTransport {
  return async (hop: PageHop): Promise<HopResponse> => {
    const address = hop.url.href
    if (address === SMOKE_URL_ARTICLE) return articleResponse()
    if (address === SMOKE_URL_MOVED) return movedResponse()
    throw new UrlFetchError('not-found')
  }
}
