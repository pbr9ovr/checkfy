import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { UrlFetchError } from './fetch-error'
import {
  classifyContentType,
  decodeContentEncoding,
  decodePageBytes,
  looksLikeHtml,
  pageCharset
} from './page-text'

/** One byte per character, for building a page in a legacy charset. */
const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0))
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
const concat = (...parts: Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => Array.from(part)))

describe('classifyContentType', () => {
  it('reads `TEXT/HTML; Charset="Windows-1252"` and application/xhtml+xml as html, empty as unknown, text/plain as other', () => {
    expect(classifyContentType('text/html')).toBe('html')
    expect(classifyContentType('TEXT/HTML; Charset="Windows-1252"')).toBe('html')
    expect(classifyContentType('  text/html ;charset=utf-8')).toBe('html')
    expect(classifyContentType('application/xhtml+xml')).toBe('html')
    expect(classifyContentType('Application/XHTML+XML; charset=utf-8')).toBe('html')

    expect(classifyContentType(null)).toBe('unknown')
    expect(classifyContentType('')).toBe('unknown')
    expect(classifyContentType('   ')).toBe('unknown')

    expect(classifyContentType('text/plain')).toBe('other')
    expect(classifyContentType('image/png')).toBe('other')
    expect(classifyContentType('application/json; charset=utf-8')).toBe('other')
    expect(classifyContentType('text/html-sandboxed')).toBe('other')
  })
})

describe('pageCharset and decodePageBytes', () => {
  it('a charset in the header decodes `Caf\xE9` as Café', () => {
    const bytes = latin1('Caf\xE9')
    expect(decodePageBytes(bytes, 'text/html; charset=windows-1252')).toBe('Café')
    expect(decodePageBytes(bytes, 'text/html; charset=iso-8859-1')).toBe('Café')
    expect(decodePageBytes(bytes, 'TEXT/HTML; Charset="Windows-1252"')).toBe('Café')
    expect(decodePageBytes(bytes, "text/html;charset='ISO-8859-1'; boundary=x")).toBe('Café')
    expect(pageCharset(bytes, 'text/html; CHARSET = Windows-1252 ')).toBe('windows-1252')
    // Without a charset the page is utf-8, so the single byte is not a letter.
    expect(decodePageBytes(bytes, 'text/html')).toBe('Caf\uFFFD')
  })

  it('a meta charset in the first 1024 bytes is used; one after 1024 bytes is not', () => {
    const meta = '<meta charset="windows-1252">'
    const early = latin1(`<html><head>${meta}</head>Caf\xE9`)
    expect(pageCharset(early, null)).toBe('windows-1252')
    expect(decodePageBytes(early, null)).toContain('Café')

    const late = latin1(`<html><head>${' '.repeat(1100)}${meta}</head>Caf\xE9`)
    expect(pageCharset(late, null)).toBe('utf-8')
    expect(decodePageBytes(late, null)).toContain('Caf\uFFFD')

    const http = latin1('<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">Caf\xE9')
    expect(decodePageBytes(http, null)).toContain('Café')
    const single = latin1("<META HTTP-EQUIV='content-type' CONTENT='text/html;charset=windows-1252'>Caf\xE9")
    expect(decodePageBytes(single, null)).toContain('Café')
    const bare = latin1('<meta charset=windows-1252>Caf\xE9')
    expect(decodePageBytes(bare, null)).toContain('Café')
  })

  it('the header charset wins over a meta, and a meta that is not a charset declaration is ignored', () => {
    const page = latin1('<meta charset="shift_jis">Caf\xE9')
    expect(pageCharset(page, 'text/html; charset=windows-1252')).toBe('windows-1252')
    expect(pageCharset(latin1('<meta name="description" content="charset=windows-1252">x'), null)).toBe('utf-8')
    expect(pageCharset(latin1('<metadata charset="windows-1252">x'), null)).toBe('utf-8')
  })

  it('a UTF-8 BOM wins over a header naming windows-1252', () => {
    const bytes = concat(Uint8Array.of(0xef, 0xbb, 0xbf), utf8('Café'))
    expect(pageCharset(bytes, 'text/html; charset=windows-1252')).toBe('utf-8')
    // The BOM is consumed, not decoded into the text.
    expect(decodePageBytes(bytes, 'text/html; charset=windows-1252')).toBe('Café')
  })

  it('a UTF-16LE BOM decodes', () => {
    const little = new Uint8Array(Buffer.from('\uFEFF<title>Héllo</title>', 'utf16le'))
    expect(pageCharset(little, 'text/html; charset=utf-8')).toBe('utf-16le')
    expect(decodePageBytes(little, null)).toBe('<title>Héllo</title>')

    const big = Uint8Array.from(Buffer.from('\uFEFF<b>é</b>', 'utf16le').swap16())
    expect(pageCharset(big, null)).toBe('utf-16be')
    expect(decodePageBytes(big, null)).toBe('<b>é</b>')
  })

  it('shift_jis from a meta decodes', () => {
    const page = concat(latin1('<meta charset="shift_jis"><p>'), Uint8Array.of(0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea))
    expect(decodePageBytes(page, null)).toBe('<meta charset="shift_jis"><p>日本語')
  })

  it('an unknown label and a meta utf-16 label fall back to utf-8', () => {
    const accented = utf8('Café')
    expect(pageCharset(accented, 'text/html; charset=no-such-charset')).toBe('utf-8')
    expect(decodePageBytes(accented, 'text/html; charset=no-such-charset')).toBe('Café')
    expect(pageCharset(utf8('<meta charset="no-such-charset">x'), null)).toBe('utf-8')
    // "replacement" is a label TextDecoder knows and refuses.
    expect(pageCharset(accented, 'text/html; charset=replacement')).toBe('utf-8')

    for (const label of ['utf-16', 'utf-16le', 'utf-16be']) {
      const page = utf8(`<meta charset="${label}">Café`)
      expect(pageCharset(page, null), label).toBe('utf-8')
      expect(decodePageBytes(page, null), label).toContain('Café')
    }
  })

  it('invalid UTF-8 bytes become U+FFFD and never throw', () => {
    const broken = Uint8Array.of(0x61, 0xff, 0xfe, 0xc3, 0x28, 0x62)
    expect(() => decodePageBytes(broken, 'text/html; charset=utf-8')).not.toThrow()
    expect(decodePageBytes(broken, 'text/html; charset=utf-8')).toBe('a\uFFFD\uFFFD\uFFFD(b')
    expect(() => decodePageBytes(broken, null)).not.toThrow()
    expect(decodePageBytes(new Uint8Array(0), null)).toBe('')
  })
})

describe('looksLikeHtml', () => {
  it('accepts a doctype after a BOM and whitespace, and refuses PNG bytes', () => {
    const doctype = utf8('<!DOCTYPE html><html></html>')
    expect(looksLikeHtml(doctype)).toBe(true)
    expect(looksLikeHtml(concat(Uint8Array.of(0xef, 0xbb, 0xbf), utf8(' \r\n\t <!doctype HTML>')))).toBe(true)
    expect(looksLikeHtml(new Uint8Array(Buffer.from('\uFEFF<html>', 'utf16le')))).toBe(true)

    for (const start of ['<html lang="en">', '<HEAD>', '<title>x</title>', '<meta charset="utf-8">', '<!-- c -->']) {
      expect(looksLikeHtml(utf8(start)), start).toBe(true)
    }

    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d)
    expect(looksLikeHtml(png)).toBe(false)
    expect(looksLikeHtml(utf8('{"title":"x"}'))).toBe(false)
    expect(looksLikeHtml(utf8('plain words, then <html>'))).toBe(false)
    expect(looksLikeHtml(new Uint8Array(0))).toBe(false)
    expect(looksLikeHtml(utf8(`${' '.repeat(600)}<html>`))).toBe(false)
  })
})

describe('decodeContentEncoding', () => {
  const page = utf8('<title>Hello</title>'.repeat(50))
  const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
  const reasonOf = (run: () => unknown): string | null => {
    try {
      run()
    } catch (error) {
      return error instanceof UrlFetchError ? error.reason : `not a UrlFetchError: ${String(error)}`
    }
    return null
  }

  it('returns the body as it is for no encoding, an empty one and identity', () => {
    expect(decodeContentEncoding(page, null, 10)).toBe(page)
    expect(decodeContentEncoding(page, '', 10)).toBe(page)
    expect(decodeContentEncoding(page, ' Identity ', 10)).toBe(page)
  })

  it('decodes gzip, x-gzip, deflate (zlib and raw) and br', () => {
    const max = 1_000_000
    expect(text(decodeContentEncoding(gzipSync(page), 'gzip', max))).toBe(text(page))
    expect(text(decodeContentEncoding(gzipSync(page), 'GZIP', max))).toBe(text(page))
    expect(text(decodeContentEncoding(gzipSync(page), 'x-gzip', max))).toBe(text(page))
    expect(text(decodeContentEncoding(deflateSync(page), 'deflate', max))).toBe(text(page))
    expect(text(decodeContentEncoding(deflateRawSync(page), 'deflate', max))).toBe(text(page))
    expect(text(decodeContentEncoding(brotliCompressSync(page), 'br', max))).toBe(text(page))
  })

  it('an unknown encoding, a stacked one or a corrupt stream is not-a-page', () => {
    expect(reasonOf(() => decodeContentEncoding(page, 'compress', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(page, 'zstd', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(gzipSync(page), 'gzip, br', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(utf8('not gzip'), 'gzip', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(gzipSync(page).subarray(0, 12), 'gzip', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(utf8('not brotli'), 'br', 1_000_000))).toBe('not-a-page')
    expect(reasonOf(() => decodeContentEncoding(utf8('not deflate'), 'deflate', 1_000_000))).toBe('not-a-page')
  })

  it('an expansion past maxBytes is too-large, for every encoding', () => {
    const big = new Uint8Array(100_000).fill(0x61)
    expect(reasonOf(() => decodeContentEncoding(gzipSync(big), 'gzip', 1000))).toBe('too-large')
    expect(reasonOf(() => decodeContentEncoding(deflateSync(big), 'deflate', 1000))).toBe('too-large')
    expect(reasonOf(() => decodeContentEncoding(deflateRawSync(big), 'deflate', 1000))).toBe('too-large')
    expect(reasonOf(() => decodeContentEncoding(brotliCompressSync(big), 'br', 1000))).toBe('too-large')
    // Exactly at the cap is fine.
    expect(decodeContentEncoding(gzipSync(big), 'gzip', big.length)).toHaveLength(big.length)
  })
})
