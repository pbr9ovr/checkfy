import { describe, expect, it } from 'vitest'
import { URL_CLAIM_FAILURES } from '../../shared/url-claim'
import { requestErrorReason, UrlFetchError } from './fetch-error'

function codeError(code: string): Error {
  return Object.assign(new Error(`failed for secret.example (${code})`), { code })
}

describe('UrlFetchError', () => {
  it('keeps its reason and its message names only the reason', () => {
    for (const reason of URL_CLAIM_FAILURES) {
      const error = new UrlFetchError(reason)
      expect(error).toBeInstanceOf(Error)
      expect(error.reason).toBe(reason)
      expect(error.message).toBe(`URL fetch failed: ${reason}`)
      expect(error.name).toBe('UrlFetchError')
    }
  })

  it('holds only its name and its reason as its own data', () => {
    expect(Object.keys(new UrlFetchError('timeout')).sort()).toEqual(['name', 'reason'])
  })
})

describe('requestErrorReason', () => {
  it('gives a UrlFetchError its own reason', () => {
    expect(requestErrorReason(new UrlFetchError('blocked-address'))).toBe('blocked-address')
    expect(requestErrorReason(new UrlFetchError('too-large'))).toBe('too-large')
  })

  it.each(['ENOTFOUND', 'EAI_NONAME', 'EAI_NODATA', 'ENODATA'])(
    'maps %s to not-found',
    (code) => {
      expect(requestErrorReason(codeError(code))).toBe('not-found')
    }
  )

  it.each([
    'ERR_TLS_CERT_ALTNAME_INVALID',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'CERT_HAS_EXPIRED',
    'EPROTO',
    'ERR_SSL_WRONG_VERSION_NUMBER'
  ])('maps %s to insecure', (code) => {
    expect(requestErrorReason(codeError(code))).toBe('insecure')
  })

  it.each([
    'CERT_NOT_YET_VALID',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'ERR_TLS_HANDSHAKE_TIMEOUT'
  ])('also maps %s to insecure', (code) => {
    expect(requestErrorReason(codeError(code))).toBe('insecure')
  })

  it('maps ECONNREFUSED, ECONNRESET, EAI_AGAIN, a codeless error and a non-error to network', () => {
    expect(requestErrorReason(codeError('ECONNREFUSED'))).toBe('network')
    expect(requestErrorReason(codeError('ECONNRESET'))).toBe('network')
    expect(requestErrorReason(codeError('EAI_AGAIN'))).toBe('network')
    expect(requestErrorReason(new Error('boom'))).toBe('network')
    expect(requestErrorReason('boom')).toBe('network')
    expect(requestErrorReason(null)).toBe('network')
    expect(requestErrorReason(undefined)).toBe('network')
    expect(requestErrorReason({ code: 42 })).toBe('network')
  })
})
