import { describe, expect, it } from 'vitest'
import { URL_INPUT_MAX_LENGTH } from '../../shared/url-claim'
import { checkPageUrl, LOCAL_NAME_SUFFIXES } from './url-target'

describe('checkPageUrl', () => {
  it.each([
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://0x7f.1/',
    'http://127.1/',
    'http://%31%32%37.0.0.1/',
    'http://１２７.0.0.1/',
    'http://0/',
    'http://0.0.0.0/',
    'http://[::]/',
    'http://[::1]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/',
    'http://10.0.0.1:8080/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://localhost/',
    'http://LOCALHOST./',
    'http://foo.localhost/',
    'http://printer.local/',
    'http://intranet.internal/',
    'http://1.0.0.127.in-addr.arpa/',
    'http://router/'
  ])('%s is refused as blocked-address', (input) => {
    expect(checkPageUrl(input)).toEqual({ ok: false, reason: 'blocked-address' })
  })

  it.each(['file:///etc/passwd', 'ftp://example.com/', 'javascript:alert(1)', 'data:text/html,hi', 'ws://example.com/'])(
    'gives not-http for %s',
    (input) => {
      expect(checkPageUrl(input)).toEqual({ ok: false, reason: 'not-http' })
    }
  )

  it('gives has-credentials for user info, a user name only and a password only', () => {
    expect(checkPageUrl('http://user:pass@example.com/')).toEqual({
      ok: false,
      reason: 'has-credentials'
    })
    expect(checkPageUrl('https://user@example.com/')).toEqual({
      ok: false,
      reason: 'has-credentials'
    })
    expect(checkPageUrl('https://:pass@example.com/')).toEqual({
      ok: false,
      reason: 'has-credentials'
    })
  })

  it('gives has-credentials before blocked-address when both apply', () => {
    expect(checkPageUrl('http://user@127.0.0.1/')).toEqual({
      ok: false,
      reason: 'has-credentials'
    })
  })

  it('gives invalid-url for an empty or blank string, a string over 2048 characters, example.com without a scheme, http://, http://[ and port 0', () => {
    for (const input of [
      '',
      '   ',
      '\t\n',
      'x'.repeat(URL_INPUT_MAX_LENGTH + 1),
      `https://example.com/${'a'.repeat(URL_INPUT_MAX_LENGTH)}`,
      'example.com',
      'www.example.com/path',
      'http://',
      'http://[',
      'http://example.com:0/',
      'https://example.com:0'
    ]) {
      expect(checkPageUrl(input), input.slice(0, 40)).toEqual({ ok: false, reason: 'invalid-url' })
    }
  })

  it('trims a string before it measures it', () => {
    const padded = `  https://example.com/${'a'.repeat(URL_INPUT_MAX_LENGTH - 'https://example.com/'.length)}  `
    expect(padded.length).toBeGreaterThan(URL_INPUT_MAX_LENGTH)
    const result = checkPageUrl(padded)
    expect(result.ok).toBe(true)
    const tooLong = `https://example.com/${'a'.repeat(URL_INPUT_MAX_LENGTH - 'https://example.com/'.length + 1)}`
    expect(checkPageUrl(tooLong)).toEqual({ ok: false, reason: 'invalid-url' })
  })

  it('passes a public name or address, with no fragment, no brackets and no trailing dot, and the default or explicit port', () => {
    const named = checkPageUrl('https://Example.com./a?b#c')
    expect(named.ok).toBe(true)
    if (!named.ok) return
    expect(named.target.hostname).toBe('example.com')
    expect(named.target.port).toBe(443)
    expect(named.target.literal).toBeNull()
    expect(named.target.url.hash).toBe('')
    expect(named.target.url.href).toBe('https://example.com./a?b')

    const plain = checkPageUrl('http://news.example.org/story')
    expect(plain.ok && plain.target.port).toBe(80)
    expect(plain.ok && plain.target.hostname).toBe('news.example.org')

    const explicit = checkPageUrl('https://news.example.org:8443/story')
    expect(explicit.ok && explicit.target.port).toBe(8443)

    const v6 = checkPageUrl('http://[2606:4700::1111]:8080/')
    expect(v6.ok).toBe(true)
    if (!v6.ok) return
    expect(v6.target.literal).toBe(6)
    expect(v6.target.port).toBe(8080)
    expect(v6.target.hostname).toBe('2606:4700::1111')

    const v4 = checkPageUrl('http://8.8.8.8/')
    expect(v4.ok).toBe(true)
    if (!v4.ok) return
    expect(v4.target.literal).toBe(4)
    expect(v4.target.hostname).toBe('8.8.8.8')
    expect(v4.target.port).toBe(80)
  })

  it('treats a mapped public IPv6 literal as a literal and a blocked one as blocked', () => {
    const mapped = checkPageUrl('http://[::ffff:8.8.8.8]/')
    expect(mapped.ok && mapped.target.literal).toBe(6)
  })

  it('checks http://evil.example\\@127.0.0.1/ by the host the parser picks (evil.example) and passes it to DNS', () => {
    const result = checkPageUrl('http://evil.example\\@127.0.0.1/')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.target.hostname).toBe('evil.example')
    expect(result.target.literal).toBeNull()
  })

  it('accepts a URL object, removes its fragment from the target and leaves the original alone', () => {
    const original = new URL('https://example.com/page?x=1#section')
    const result = checkPageUrl(original)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.target.url.hash).toBe('')
    expect(result.target.url).not.toBe(original)
    expect(original.hash).toBe('#section')
    expect(original.href).toBe('https://example.com/page?x=1#section')
  })

  it('checks a URL object by the same rules', () => {
    expect(checkPageUrl(new URL('http://127.0.0.1/'))).toEqual({
      ok: false,
      reason: 'blocked-address'
    })
    expect(checkPageUrl(new URL('ftp://example.com/'))).toEqual({ ok: false, reason: 'not-http' })
  })

  it('does not refuse a public name that merely contains a local word', () => {
    for (const input of [
      'https://localhost.example.com/',
      'https://notlocal.com/',
      'https://example.arpa.org/',
      'https://local.example.com/'
    ]) {
      expect(checkPageUrl(input).ok, input).toBe(true)
    }
  })

  it('refuses a name with a trailing dot only after the dot is stripped', () => {
    expect(checkPageUrl('http://router./')).toEqual({ ok: false, reason: 'blocked-address' })
    expect(checkPageUrl('http://printer.local./')).toEqual({
      ok: false,
      reason: 'blocked-address'
    })
  })

  it.each([
    'http://localhost../',
    'http://router../',
    'http://printer.local../',
    'http://127.0.0.1../',
    'http://example.com../',
    'https://news.example...:8443/'
  ])('%s keeps a dot after the one that is stripped, so it is refused as invalid-url before any lookup', (input) => {
    expect(checkPageUrl(input)).toEqual({ ok: false, reason: 'invalid-url' })
  })
})

describe('LOCAL_NAME_SUFFIXES', () => {
  it('lists the four local suffixes', () => {
    expect([...LOCAL_NAME_SUFFIXES]).toEqual(['.localhost', '.local', '.internal', '.arpa'])
  })
})
