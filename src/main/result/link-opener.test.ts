import { describe, expect, it, vi } from 'vitest'
import type { ResultState } from '../../shared/result'
import { citationUrls, openCitationLink, type OpenLinkDeps } from './link-opener'
import { makeCheckResult } from './result-fixtures'

const LOG_MESSAGE = 'CHECKFY: a source link could not be opened'

function makeDeps(
  allowed: readonly string[],
  openExternal = vi.fn(async (_url: string): Promise<void> => undefined)
) {
  const log = vi.fn((_message: string) => undefined)
  const deps: OpenLinkDeps = { allowedUrls: () => allowed, openExternal, log }
  return { deps, openExternal, log }
}

describe('openCitationLink', () => {
  it('opens an allowed citation URL through openExternal with its parsed href', async () => {
    const { deps, openExternal, log } = makeDeps(['https://EXAMPLE.org'])

    await expect(openCitationLink('https://EXAMPLE.org', deps)).resolves.toEqual({ ok: true })

    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith('https://example.org/')
    expect(log).not.toHaveBeenCalled()
  })

  it('refuses a URL that is not a citation of the latest result without calling openExternal', async () => {
    const { deps, openExternal } = makeDeps(['https://example.org/r1'])

    await expect(openCitationLink('https://invented.example/page', deps)).resolves.toEqual({
      ok: false,
      reason: 'not-allowed'
    })
    // An exact string match: a different spelling of an allowed URL is not that citation.
    await expect(openCitationLink('https://example.org/r1/', deps)).resolves.toEqual({
      ok: false,
      reason: 'not-allowed'
    })

    expect(openExternal).not.toHaveBeenCalled()
  })

  it('refuses a non-http(s) URL even when it is in the allowed list', async () => {
    const { deps, openExternal } = makeDeps(['file:///C:/Windows/win.ini', 'javascript:alert(1)'])

    for (const url of ['file:///C:/Windows/win.ini', 'javascript:alert(1)']) {
      await expect(openCitationLink(url, deps)).resolves.toEqual({ ok: false, reason: 'not-allowed' })
    }

    expect(openExternal).not.toHaveBeenCalled()
  })

  it('refuses a value that is not a string even when the renderer sends one', async () => {
    const { deps, openExternal } = makeDeps(['https://example.org/r1'])

    await expect(openCitationLink(undefined as unknown as string, deps)).resolves.toEqual({
      ok: false,
      reason: 'not-allowed'
    })

    expect(openExternal).not.toHaveBeenCalled()
  })

  it('a rejected openExternal gives failed and logs the fixed message without the URL', async () => {
    const url = 'https://example.org/secret-path?token=abc'
    const openExternal = vi.fn(async (_url: string) => {
      throw new Error(`no handler for ${url}`)
    })
    const { deps, log } = makeDeps([url], openExternal)

    await expect(openCitationLink(url, deps)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(LOG_MESSAGE)
    expect(log.mock.calls.flat().some((argument) => String(argument).includes('example.org'))).toBe(false)
  })

  it('an openExternal that throws synchronously gives failed too', async () => {
    const url = 'https://example.org/r1'
    const openExternal = vi.fn((_url: string): Promise<void> => {
      throw new Error('boom')
    })
    const { deps, log } = makeDeps([url], openExternal)

    await expect(openCitationLink(url, deps)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(log).toHaveBeenCalledWith(LOG_MESSAGE)
  })
})

describe('citationUrls', () => {
  it('lists both sides of a finished state and nothing for idle or checking', () => {
    const finished: ResultState = { phase: 'finished', result: makeCheckResult() }

    expect(citationUrls(finished)).toEqual([
      'https://example.org/r1',
      'https://example.com/r2',
      'https://example.net/r3'
    ])
    expect(citationUrls({ phase: 'idle' })).toEqual([])
    expect(
      citationUrls({
        phase: 'checking',
        started: {
          checkId: 'check-test-1',
          claim: 'Water boils at 100 degrees Celsius.',
          source: 'screenshot',
          startedAt: '2026-01-01T00:00:00.000Z'
        }
      })
    ).toEqual([])
  })
})
