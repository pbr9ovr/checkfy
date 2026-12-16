// Valid check results for tests in the node project. The renderer's FAKE_CHECK_RESULT lives
// under the DOM tsconfig and cannot be imported here. Imported by tests only.

import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import type { Citation, CheckResult } from '../../shared/check'

export function makeCitation(id: string, host: string): Citation {
  return {
    id,
    url: `https://${host}/${id}`,
    title: `Source ${id}`,
    snippet: `A passage from ${host} about the claim.`
  }
}

/** A valid RATED result. An override of `rating: null` also needs a status other than `rated`. */
export function makeCheckResult(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    checkId: 'check-test-1',
    claim: 'Water boils at 100 degrees Celsius at sea level.',
    source: 'screenshot',
    status: 'rated',
    rating: 6,
    supporting: [makeCitation('r1', 'example.org'), makeCitation('r2', 'example.com')],
    contradicting: [makeCitation('r3', 'example.net')],
    explanation: 'Two sources support the claim and one reports a lower boiling point at altitude.',
    reasoning:
      'Source [r1] and source [r2] both describe water boiling at 100 degrees Celsius at sea level. ' +
      'Source [r3] reports a lower boiling point at altitude, which does not apply at sea level.',
    modelId: CHECKFY_DEFAULT_MODEL_ID,
    finishedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}
