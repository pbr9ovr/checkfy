// The registry the smoke test runs the check against. Nothing here reaches a network: `index.ts` uses it
// only when the smoke hooks are enabled (`smokeHooksEnabled`), the gate of the capture and claim smoke
// seams. The Playwright spec imports `SMOKE_SEARCH_HITS` from this file, so it imports light modules
// only: no registry value, no SDK and no Electron.

import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import type { AdapterRegistry } from '../providers/registry'
import type { SearchHit } from './adapters'
import { createFakeModelAdapter, createFakeSearchAdapter } from './fake-adapters'

/** Four hits on four hosts. The first three give the sea-level figure; the fourth reports a lower value. */
export const SMOKE_SEARCH_HITS: SearchHit[] = [
  {
    url: 'https://example.org/boiling-point',
    title: 'Boiling point of water',
    snippet: 'At standard sea level pressure, pure water boils at 100 degrees Celsius.'
  },
  {
    url: 'https://example.com/water-facts',
    title: 'Water facts',
    snippet: 'Water reaches its boiling point at 100 degrees Celsius when the air pressure matches sea level.'
  },
  {
    url: 'https://example.net/sea-level',
    title: 'Boiling water at sea level',
    // A word wrapped in strong, as a search provider can return it: `toPlainText` removes the tags.
    snippet: 'Measured at sea level, water boils at <strong>100</strong> degrees Celsius.'
  },
  {
    url: 'https://example.edu/altitude',
    title: 'Boiling water at altitude',
    snippet: 'On a high mountain the air pressure drops, so water boils at a lower temperature than at sea level.'
  }
]

/** What the smoke model says: it cites r9, which was never retrieved, and writes a link that is not a result. */
export const SMOKE_MODEL_OUTPUT: string = JSON.stringify({
  supporting: ['r1', 'r2', 'r3', 'r9'],
  contradicting: ['r4'],
  explanation: 'Three sources support the claim and one [r4] reports a lower boiling point at altitude.',
  reasoning:
    '[r1], [r2] and [r3] give the sea-level figure. [r4] covers altitude. [r9] and https://invented.example/page add nothing.'
})

const SMOKE_MODEL_IDS: readonly string[] = [CHECKFY_DEFAULT_MODEL_ID]

export function createSmokeAdapterRegistry(): AdapterRegistry {
  return {
    search: () => createFakeSearchAdapter({ hits: SMOKE_SEARCH_HITS }, 'smoke-search'),
    model: (modelId) =>
      SMOKE_MODEL_IDS.includes(modelId) ? createFakeModelAdapter({ output: SMOKE_MODEL_OUTPUT }, modelId) : null
  }
}
