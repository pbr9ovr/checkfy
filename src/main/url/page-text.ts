import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib'
import { UrlFetchError } from './fetch-error'

// What a fetched page's bytes mean: its content type, content encoding and charset. Pure apart from node:zlib.

/** How a `Content-Type` header reads: a page we can take a headline from, no header at all, or something else. */
export type ContentKind = 'html' | 'unknown' | 'other'

const HTML_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml'])

/**
 * `text/html` and `application/xhtml+xml` read as `html`, in any letter case and
 * whatever their parameters. An absent or empty header reads as `unknown`, and
 * anything else as `other`.
 */
export function classifyContentType(header: string | null): ContentKind {
  const essence = (header ?? '').split(';')[0]!.trim().toLowerCase()
  if (essence === '') return 'unknown'
  return HTML_TYPES.has(essence) ? 'html' : 'other'
}

/** How many leading bytes `looksLikeHtml` reads. */
const HTML_SNIFF_BYTES = 512

/** How many leading bytes `pageCharset` reads when it looks for a meta declaration. */
const META_SNIFF_BYTES = 1024

const HTML_STARTS = ['<!doctype html', '<html', '<head', '<title', '<meta', '<!--'] as const

/** A byte order mark: the label of the encoding it announces and how many bytes it takes. */
function byteOrderMark(bytes: Uint8Array): { label: string; length: number } | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { label: 'utf-8', length: 3 }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { label: 'utf-16le', length: 2 }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { label: 'utf-16be', length: 2 }
  return null
}

/**
 * True when the first 512 bytes, after a BOM and whitespace, start like an HTML
 * document: a doctype, `<html`, `<head`, `<title`, `<meta` or a comment.
 */
export function looksLikeHtml(bytes: Uint8Array): boolean {
  const bom = byteOrderMark(bytes)
  const start = bom?.length ?? 0
  const head = new TextDecoder(bom?.label ?? 'windows-1252').decode(bytes.subarray(start, start + HTML_SNIFF_BYTES))
  const text = head.trimStart().toLowerCase()
  return HTML_STARTS.some((prefix) => text.startsWith(prefix))
}

/** A RangeError from zlib that says the output went past `maxOutputLength`. */
function isTooLarge(error: unknown): boolean {
  return error instanceof RangeError && (error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE'
}

/**
 * Undoes the `Content-Encoding` of a body. No encoding or `identity` returns the
 * body as it is. gzip, deflate and br are decoded with output capped at
 * `maxBytes`: going over gives `too-large`, a corrupt stream or any other
 * encoding gives `not-a-page`. CHECKFY asks for `identity`; this only covers
 * servers that ignore it.
 */
export function decodeContentEncoding(body: Uint8Array, encoding: string | null, maxBytes: number): Uint8Array {
  const label = (encoding ?? '').trim().toLowerCase()
  if (label === '' || label === 'identity') return body

  const options = { maxOutputLength: maxBytes }
  try {
    switch (label) {
      case 'gzip':
      case 'x-gzip':
        return gunzipSync(body, options)
      case 'deflate':
        try {
          return inflateSync(body, options)
        } catch (error) {
          // A server that sends raw deflate without the zlib wrapper: retry, unless the size cap was the problem.
          if (isTooLarge(error)) throw error
          return inflateRawSync(body, options)
        }
      case 'br':
        return brotliDecompressSync(body, options)
      default:
        throw new UrlFetchError('not-a-page')
    }
  } catch (error) {
    if (error instanceof UrlFetchError) throw error
    throw new UrlFetchError(isTooLarge(error) ? 'too-large' : 'not-a-page')
  }
}

/** The label `TextDecoder` would use for `label`, or `null` when it refuses the label. */
function decoderEncoding(label: string): string | null {
  try {
    return new TextDecoder(label).encoding
  } catch {
    return null
  }
}

const HEADER_CHARSET = /;\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]*))/i

/** The `charset` parameter of a `Content-Type` header, lowercase and unquoted, or `null`. */
function headerCharset(contentType: string | null): string | null {
  const match = contentType === null ? null : HEADER_CHARSET.exec(contentType)
  const label = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim().toLowerCase()
  return label === '' ? null : label
}

const META_TAG = /<meta(?=[\s/>])[^>]*>/gi
const META_ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g
const CONTENT_CHARSET = /charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"';]+))/i

/** The charset a `<meta charset>` or `<meta http-equiv="content-type">` in the first 1024 bytes names, lowercase, or `null`. */
function metaCharset(bytes: Uint8Array): string | null {
  // One character per byte, so a tag is found whatever the page's real charset.
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, META_SNIFF_BYTES))
  for (const tag of head.matchAll(META_TAG)) {
    const attributes = new Map<string, string>()
    for (const attribute of tag[0].slice('<meta'.length).matchAll(META_ATTRIBUTE)) {
      const name = attribute[1]!.toLowerCase()
      if (!attributes.has(name)) attributes.set(name, attribute[2] ?? attribute[3] ?? attribute[4] ?? '')
    }

    const direct = attributes.get('charset')?.trim().toLowerCase()
    if (direct) return direct
    if (attributes.get('http-equiv')?.trim().toLowerCase() === 'content-type') {
      const declared = CONTENT_CHARSET.exec(attributes.get('content') ?? '')
      const label = (declared?.[1] ?? declared?.[2] ?? declared?.[3] ?? '').trim().toLowerCase()
      if (label !== '') return label
    }
  }
  return null
}

/**
 * The charset to decode a page with. The first of these that applies: a BOM,
 * the `charset` parameter of `contentType`, a meta declaration in the first
 * 1024 bytes, then `utf-8`. A label `TextDecoder` refuses becomes `utf-8`, and
 * so does a utf-16 label found in a meta (the HTML rule: a page that is
 * readable as a meta cannot be utf-16).
 */
export function pageCharset(bytes: Uint8Array, contentType: string | null): string {
  const bom = byteOrderMark(bytes)
  if (bom !== null) return bom.label

  const fromHeader = headerCharset(contentType)
  if (fromHeader !== null) return decoderEncoding(fromHeader) === null ? 'utf-8' : fromHeader

  const fromMeta = metaCharset(bytes)
  if (fromMeta !== null) {
    const encoding = decoderEncoding(fromMeta)
    return encoding === null || encoding.startsWith('utf-16') ? 'utf-8' : fromMeta
  }
  return 'utf-8'
}

/** Decodes a page with `pageCharset`. Bytes that are not valid in that charset become U+FFFD; it never throws. */
export function decodePageBytes(bytes: Uint8Array, contentType: string | null): string {
  return new TextDecoder(pageCharset(bytes, contentType), { fatal: false }).decode(bytes)
}
