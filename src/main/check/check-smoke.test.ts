import { describe, expect, it } from 'vitest'
import { findBannedWording } from '../../../scripts/checks/wording-rules'
import { CHECKFY_DEFAULT_MODEL_ID, findCheckResultProblems, type CheckResult } from '../../shared/check'
import { confirmClaimText } from '../claim/confirmed-claim'
import { createCheckService, type CheckEvent } from './check-service'
import { SMOKE_MODEL_OUTPUT, SMOKE_SEARCH_HITS, createSmokeAdapterRegistry } from './check-smoke'
import { normalizeSearchResults } from './search-results'

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'

async function runSmokeCheck(): Promise<{ result: CheckResult; events: CheckEvent[] }> {
  const minted = confirmClaimText(CLAIM_TEXT, 'screenshot')
  if (!minted.ok) throw new Error(`expected a minted claim, got ${minted.reason}`)
  const events: CheckEvent[] = []
  const service = createCheckService({
    registry: createSmokeAdapterRegistry(),
    selectModelId: () => CHECKFY_DEFAULT_MODEL_ID,
    isOnline: () => true,
    publish: (event) => events.push(event),
    secrets: () => []
  })
  const result = await service.run(minted.claim)
  return { result, events }
}

describe('the smoke adapter registry', () => {
  it('through the real service gives rated 7, supporting r1-r3, contradicting r4, no r9 and no invented link', async () => {
    const { result, events } = await runSmokeCheck()

    expect(findCheckResultProblems(result)).toEqual([])
    expect(result.status).toBe('rated')
    expect(result.rating).toBe(7)
    expect(result.claim).toBe(CLAIM_TEXT)
    expect(result.supporting.map((citation) => citation.id)).toEqual(['r1', 'r2', 'r3'])
    expect(result.contradicting.map((citation) => citation.id)).toEqual(['r4'])
    expect(result.explanation).toBe(
      'Three sources support the claim and one reports a lower boiling point at altitude.'
    )
    for (const marker of ['[r1]', '[r2]', '[r3]', '[r4]']) {
      expect(result.reasoning, marker).toContain(marker)
    }
    expect(result.reasoning).not.toContain('r9')
    expect(result.reasoning).not.toContain('invented.example')
    expect(result.reasoning).not.toMatch(/https?:\/\//)

    expect(events.map((event) => (event.type === 'progress' ? `progress ${event.payload.stage}` : event.type))).toEqual([
      'started',
      'progress searching',
      'progress assessing',
      'finished'
    ])
  })

  it('only cites the smoke hits', async () => {
    const { result } = await runSmokeCheck()
    const known = new Set(SMOKE_SEARCH_HITS.map((hit) => hit.url))
    for (const citation of [...result.supporting, ...result.contradicting]) {
      expect(known.has(citation.url), citation.url).toBe(true)
    }
  })

  it('gives null for an unknown model id', () => {
    const registry = createSmokeAdapterRegistry()
    expect(registry.model('not-a-model')).toBeNull()
    expect(registry.model('')).toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).not.toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)?.providerId).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(registry.search()?.providerId).toBe('smoke-search')
  })

  it('has four hits on four hosts', () => {
    const hosts = SMOKE_SEARCH_HITS.map((hit) => new URL(hit.url).host)
    expect(hosts).toHaveLength(4)
    expect(new Set(hosts).size).toBe(4)
  })
})

describe('the smoke fixtures', () => {
  it('contain no banned wording', () => {
    const texts = [
      ...SMOKE_SEARCH_HITS.flatMap((hit) => [hit.title, hit.snippet]),
      SMOKE_MODEL_OUTPUT,
      CLAIM_TEXT
    ]
    for (const text of texts) {
      expect(findBannedWording(text), text).toEqual([])
    }
  })

  it('arrive without tags, even for the snippet that wraps a word in strong', () => {
    const wrapped = SMOKE_SEARCH_HITS.filter((hit) => hit.snippet.includes('<strong>'))
    expect(wrapped).toHaveLength(1)

    const results = normalizeSearchResults(SMOKE_SEARCH_HITS)
    expect(results.map((result) => result.id)).toEqual(['r1', 'r2', 'r3', 'r4'])
    for (const result of results) {
      expect(result.snippet, result.id).not.toMatch(/[<>]/)
    }
    const plain = wrapped[0]?.snippet.replace(/<\/?strong>/g, '')
    expect(results.some((result) => result.snippet === plain)).toBe(true)
  })

  it('has an altitude hit that reports a lower boiling point', () => {
    const altitude = SMOKE_SEARCH_HITS.find((hit) => hit.url === 'https://example.edu/altitude')
    expect(altitude?.snippet).toMatch(/lower/)
  })
})
