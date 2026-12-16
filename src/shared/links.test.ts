import { describe, expect, it } from 'vitest'
import { LINK_MAX_CHARS, isOpenableUrl } from './links'

describe('isOpenableUrl', () => {
  it('accepts http and https URLs', () => {
    for (const url of [
      'https://example.org/boiling',
      'http://example.com/water?x=1#top',
      'https://example.net:8443/a/b'
    ]) {
      expect(isOpenableUrl(url), url).toBe(true)
    }
  })

  it('rejects other schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      'file:///C:/Windows/win.ini',
      'ftp://x.example/',
      'data:text/html,x',
      'mailto:a@x.example',
      'ms-settings:',
      'search-ms:query=x',
      '\\\\server\\share',
      'C:\\x'
    ]) {
      expect(isOpenableUrl(url), url).toBe(false)
    }
  })

  it('rejects relative, empty, non-string, credential and over-long URLs', () => {
    expect(LINK_MAX_CHARS).toBe(2048)
    const atLimit = 'https://x.example/' + 'a'.repeat(LINK_MAX_CHARS - 18)
    const overLimit = 'https://x.example/' + 'a'.repeat(2049 - 18)
    expect(atLimit).toHaveLength(2048)
    expect(overLimit).toHaveLength(2049)
    expect(isOpenableUrl(atLimit)).toBe(true)

    for (const value of [
      '/a',
      '',
      42,
      null,
      undefined,
      {},
      'https://u:p@x.example/',
      'https://u@x.example/',
      overLimit,
      'https://x.example/a b',
      'https://x.example/a\nb',
      'https://x.example/a\tb',
      'https://x.example/a\u0000b',
      'https://x.example/a\u007fb',
      'https://x.example/a\u0085b',
      'https://x.example/a\u00a0b',
      ' https://x.example/'
    ]) {
      expect(isOpenableUrl(value), String(value)).toBe(false)
    }
  })
})
