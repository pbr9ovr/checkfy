import { describe, expect, it } from 'vitest'
import {
  SEARCH_MAX_RESULTS,
  SEARCH_QUERY_MAX_CHARS,
  SNIPPET_MAX_CHARS,
  TITLE_MAX_CHARS,
  buildSearchQuery,
  cutAtWord,
  hostOf,
  normalizeSearchResults,
  toPlainText
} from './search-results'

function hit(url: string, snippet = 'A snippet', title = 'A title'): Record<string, unknown> {
  return { url, title, snippet }
}

describe('constants', () => {
  it('pins the limits', () => {
    expect(SEARCH_MAX_RESULTS).toBe(8)
    expect(SEARCH_QUERY_MAX_CHARS).toBe(300)
    expect(TITLE_MAX_CHARS).toBe(200)
    expect(SNIPPET_MAX_CHARS).toBe(500)
  })
})

describe('buildSearchQuery', () => {
  it('collapses whitespace and keeps short text', () => {
    expect(buildSearchQuery('  Water \n boils\t at   100 degrees  ')).toBe(
      'Water boils at 100 degrees'
    )
    expect(buildSearchQuery('x'.repeat(300))).toBe('x'.repeat(300))
  })

  it('cuts long text at a word boundary within 300 characters', () => {
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`)
    const long = words.join(' ')
    const query = buildSearchQuery(long)
    expect(query.length).toBeLessThanOrEqual(SEARCH_QUERY_MAX_CHARS)
    expect(long.startsWith(query)).toBe(true)
    expect(long[query.length]).toBe(' ')
    expect(query.endsWith(' ')).toBe(false)
  })

  it('keeps a word that ends exactly at character 300', () => {
    const text = `${'a'.repeat(299)} tail`
    expect(buildSearchQuery(text)).toBe('a'.repeat(299))
    const exact = `${'a'.repeat(300)} tail`
    expect(buildSearchQuery(exact)).toBe('a'.repeat(300))
  })

  it('hard-cuts at 300 when there is no space', () => {
    expect(buildSearchQuery('y'.repeat(450))).toBe('y'.repeat(300))
  })
})

describe('toPlainText', () => {
  it('strips tags and decodes entities', () => {
    expect(toPlainText('<strong>Water</strong> &amp; heat &#39;100&#x27;')).toBe(
      "Water & heat '100'"
    )
  })

  it('decodes in one pass so an escaped entity is not decoded twice', () => {
    expect(toPlainText('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
    expect(toPlainText('1 &lt; 2 &gt; 0 &quot;ok&quot; &apos;x&apos;')).toBe('1 < 2 > 0 "ok" \'x\'')
  })

  it('turns &nbsp; into a space and collapses whitespace', () => {
    expect(toPlainText('a&nbsp;&nbsp;b\n\n c\t d')).toBe('a b c d')
  })

  it('removes a numeric entity that is not a valid code point, without throwing', () => {
    expect(toPlainText('a&#1114112;b')).toBe('ab')
    expect(toPlainText('a&#xFFFFFFFFFFFFFFFFFFFF;b')).toBe('ab')
    expect(toPlainText('a&#xD800;b')).toBe('ab')
  })

  it('removes control characters, including ones that arrive as entities', () => {
    expect(toPlainText('a\u0000b\u0007c&#0;d&#7;e')).toBe('abcde')
  })

  it('removes invisible format characters, including bidi overrides and ones that arrive as entities', () => {
    expect(toPlainText('ht​tps://a.example ‮b&#x200B;c&#x202E;d﻿e')).toBe('https://a.example bcde')
  })

  it('decodes a valid numeric entity above the basic plane', () => {
    expect(toPlainText('&#x1F600;')).toBe('\u{1F600}')
  })

  it('trims', () => {
    expect(toPlainText('  <p> hi </p>  ')).toBe('hi')
  })
})

describe('hostOf', () => {
  it('lowercases and strips www', () => {
    expect(hostOf('https://WWW.Example.ORG/Path?q=1')).toBe('example.org')
    expect(hostOf('http://news.example.org')).toBe('news.example.org')
  })

  it('returns an unparsable input lowercased', () => {
    expect(hostOf('Not A URL')).toBe('not a url')
  })
})

describe('cutAtWord', () => {
  it('returns text that fits unchanged', () => {
    expect(cutAtWord('short text', 10)).toBe('short text')
  })

  it('cuts on a word boundary and keeps the total within the limit', () => {
    const out = cutAtWord('alpha beta gamma delta', 14)
    expect(out).toBe('alpha beta…')
    expect(out.length).toBeLessThanOrEqual(14)
  })

  it('keeps a word that ends exactly where the ellipsis begins', () => {
    expect(cutAtWord('alpha beta gamma', 11)).toBe('alpha beta…')
  })

  it('hard-cuts when there is no usable space', () => {
    const out = cutAtWord('z'.repeat(50), 10)
    expect(out).toBe(`${'z'.repeat(9)}…`)
    expect(out.length).toBe(10)
  })

  it('trims trailing whitespace before the ellipsis', () => {
    expect(cutAtWord('alpha   beta gamma', 12)).toBe('alpha…')
  })

  it('does not leave half of a surrogate pair', () => {
    const out = cutAtWord('\u{1F600}'.repeat(10), 6)
    expect(out.length).toBeLessThanOrEqual(6)
    expect(out).toBe(`${'\u{1F600}'.repeat(2)}…`)
  })

  it('gives an empty string for a limit of zero', () => {
    expect(cutAtWord('abc', 0)).toBe('')
  })
})

describe('normalizeSearchResults', () => {
  it('assigns r1..rN in order', () => {
    const out = normalizeSearchResults([
      hit('https://a.example/1'),
      hit('https://b.example/2'),
      hit('https://c.example/3')
    ])
    expect(out.map((r) => r.id)).toEqual(['r1', 'r2', 'r3'])
    expect(out.map((r) => r.url)).toEqual([
      'https://a.example/1',
      'https://b.example/2',
      'https://c.example/3'
    ])
  })

  it('drops javascript:, file:, ftp:, unparsable and user:pass URLs', () => {
    const out = normalizeSearchResults([
      hit('javascript:alert(1)'),
      hit('file:///etc/passwd'),
      hit('ftp://files.example/a'),
      hit('not a url'),
      hit('https://user:pass@secret.example/a'),
      hit('https://user@secret.example/b'),
      hit('   '),
      { title: 'no url', snippet: 'text' },
      { url: 42, title: 't', snippet: 's' },
      hit('https://ok.example/a')
    ])
    expect(out.map((r) => r.url)).toEqual(['https://ok.example/a'])
    expect(out[0].id).toBe('r1')
  })

  it('trims the url and keeps the trimmed string as returned', () => {
    const out = normalizeSearchResults([hit('  HTTPS://Example.org/A?b=1  ')])
    expect(out[0].url).toBe('HTTPS://Example.org/A?b=1')
  })

  it('drops a hit with an empty snippet; an empty title becomes the host', () => {
    const out = normalizeSearchResults([
      hit('https://a.example/1', '   '),
      hit('https://b.example/2', '<b></b> &nbsp; '),
      { url: 'https://c.example/3', title: 'No snippet at all' },
      hit('https://www.d.example/4', 'Has text', '  '),
      hit('https://e.example/5', 'Has text', '<i></i>')
    ])
    expect(out.map((r) => [r.id, r.title])).toEqual([
      ['r1', 'd.example'],
      ['r2', 'e.example']
    ])
  })

  it('dedupes by host, path and query, ignoring hash, trailing slash and host case', () => {
    const out = normalizeSearchResults([
      hit('https://Example.org/a/b?x=1#top'),
      hit('https://example.org/a/b/?x=1'),
      hit('http://EXAMPLE.org/a/b?x=1#other'),
      hit('https://example.org/a/b?x=2'),
      hit('https://example.org/a/c?x=1'),
      hit('https://www.example.org/a/b?x=1'),
      hit('https://example.org:8443/a/b?x=1')
    ])
    expect(out.map((r) => r.url)).toEqual([
      'https://Example.org/a/b?x=1#top',
      'https://example.org/a/b?x=2',
      'https://example.org/a/c?x=1',
      'https://www.example.org/a/b?x=1',
      'https://example.org:8443/a/b?x=1'
    ])
    expect(out.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
  })

  it('does not let a dropped hit claim the key of a later duplicate', () => {
    const out = normalizeSearchResults([
      hit('https://a.example/x', ''),
      hit('https://a.example/x', 'Real text')
    ])
    expect(out).toHaveLength(1)
    expect(out[0].snippet).toBe('Real text')
  })

  it('caps at max', () => {
    const hits = Array.from({ length: 20 }, (_, i) => hit(`https://h${i}.example/p`))
    expect(normalizeSearchResults(hits)).toHaveLength(SEARCH_MAX_RESULTS)
    const three = normalizeSearchResults(hits, 3)
    expect(three.map((r) => r.id)).toEqual(['r1', 'r2', 'r3'])
    expect(normalizeSearchResults(hits, 0)).toEqual([])
  })

  it('caps title and snippet length with an ellipsis', () => {
    const longTitle = Array.from({ length: 80 }, (_, i) => `title${i}`).join(' ')
    const longSnippet = Array.from({ length: 200 }, (_, i) => `snip${i}`).join(' ')
    const [only] = normalizeSearchResults([hit('https://a.example/1', longSnippet, longTitle)])
    expect(only.title.length).toBeLessThanOrEqual(TITLE_MAX_CHARS)
    expect(only.title.endsWith('…')).toBe(true)
    expect(only.snippet.length).toBeLessThanOrEqual(SNIPPET_MAX_CHARS)
    expect(only.snippet.endsWith('…')).toBe(true)
    expect(longSnippet.startsWith(only.snippet.slice(0, -1))).toBe(true)
  })

  it('cleans markup out of title and snippet', () => {
    const [only] = normalizeSearchResults([
      hit('https://a.example/1', 'The <strong>moon</strong> &amp; stars', '<b>Sky</b> facts')
    ])
    expect(only.snippet).toBe('The moon & stars')
    expect(only.title).toBe('Sky facts')
  })

  it('skips non-object hits', () => {
    const out = normalizeSearchResults([
      null,
      undefined,
      'https://a.example/1',
      42,
      true,
      hit('https://b.example/2')
    ])
    expect(out.map((r) => r.id)).toEqual(['r1'])
    expect(out[0].url).toBe('https://b.example/2')
  })

  it('output objects have exactly id, url, title and snippet', () => {
    const input = { ...hit('https://a.example/1'), extra: 'x', rating: 10, id: 'evil' }
    const [only] = normalizeSearchResults([input])
    expect(Object.keys(only).sort()).toEqual(['id', 'snippet', 'title', 'url'])
    expect(only.id).toBe('r1')
  })

  it('gives an empty list for nothing', () => {
    expect(normalizeSearchResults([])).toEqual([])
  })

  it('still drops a hit with no snippet by default', () => {
    const titleOnly = [{ url: 'https://a.example/1', title: 'Only a title' }]
    expect(normalizeSearchResults(titleOnly)).toEqual([])
    expect(normalizeSearchResults(titleOnly, SEARCH_MAX_RESULTS, {})).toEqual([])
    expect(normalizeSearchResults(titleOnly, SEARCH_MAX_RESULTS, { requireSnippet: true })).toEqual([])
  })

  it('requireSnippet false keeps a title-only hit, falls back to the host for an empty title and drops a non-http URL', () => {
    const out = normalizeSearchResults(
      [
        { url: 'https://a.example/1', title: 'Only a title' },
        { url: 'https://www.b.example/2', title: '  ' },
        { url: 'https://c.example/3', title: 'Empty snippet', snippet: '<b></b>' },
        { url: 'ftp://d.example/4', title: 'Not a web page' },
        { url: 'javascript:alert(1)', title: 'Script' },
        { url: 'https://a.example/1', title: 'Same page again' }
      ],
      SEARCH_MAX_RESULTS,
      { requireSnippet: false }
    )
    expect(out).toEqual([
      { id: 'r1', url: 'https://a.example/1', title: 'Only a title', snippet: '' },
      { id: 'r2', url: 'https://www.b.example/2', title: 'b.example', snippet: '' },
      { id: 'r3', url: 'https://c.example/3', title: 'Empty snippet', snippet: '' }
    ])
  })
})
