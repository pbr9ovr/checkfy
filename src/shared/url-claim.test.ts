import { describe, expect, it } from 'vitest'
import {
  isUrlClaimFailure,
  URL_CLAIM_FAILURES,
  URL_INPUT_MAX_LENGTH,
  type UrlClaimResult
} from './url-claim'

describe('URL_CLAIM_FAILURES', () => {
  it('has the sixteen reasons, each once', () => {
    expect([...URL_CLAIM_FAILURES]).toEqual([
      'invalid-url',
      'not-http',
      'has-credentials',
      'blocked-address',
      'not-found',
      'network',
      'insecure',
      'timeout',
      'too-large',
      'too-many-redirects',
      'http-error',
      'not-a-page',
      'no-headline',
      'review-failed',
      'cancelled',
      'failed'
    ])
    expect(URL_CLAIM_FAILURES).toHaveLength(16)
    expect(new Set(URL_CLAIM_FAILURES).size).toBe(16)
  })
})

describe('isUrlClaimFailure', () => {
  it.each([...URL_CLAIM_FAILURES])('accepts %s', (reason) => {
    expect(isUrlClaimFailure(reason)).toBe(true)
  })

  it('refuses others', () => {
    for (const bad of ['NETWORK', '', null, 1, undefined, {}, ['network'], 'network ']) {
      expect(isUrlClaimFailure(bad)).toBe(false)
    }
  })

  it('narrows a result to the failure shape', () => {
    const result: UrlClaimResult = { ok: false, reason: 'timeout' }
    expect(result.ok === false && isUrlClaimFailure(result.reason)).toBe(true)
  })
})

describe('URL_INPUT_MAX_LENGTH', () => {
  it('is 2048', () => {
    expect(URL_INPUT_MAX_LENGTH).toBe(2048)
  })
})
