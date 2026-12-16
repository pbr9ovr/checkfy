// The latest check, held in memory only. One `ResultState` lives in a closure variable: there is
// no list, no history and nothing is written anywhere, so a new check drops the previous result.

import type { ResultState } from '../../shared/result'
import type { CheckEvent } from '../check/check-service'

export interface LatestResult {
  get(): ResultState
  /**
   * Applies one check event. Returns `true` when it changed the state: every `started`, and the
   * `finished` of the check that is running. A `finished` for any other check (a replaced check
   * ends as `cancelled` after the newer `started`), while idle, or a second one for the same
   * check changes nothing and returns `false`.
   */
  apply(event: CheckEvent): boolean
}

export function createLatestResult(): LatestResult {
  let state: ResultState = { phase: 'idle' }

  return {
    get: () => state,
    apply(event) {
      if (event.type === 'started') {
        state = { phase: 'checking', started: event.payload }
        return true
      }
      if (state.phase !== 'checking' || state.started.checkId !== event.payload.checkId) {
        return false
      }
      state = { phase: 'finished', result: event.payload }
      return true
    }
  }
}
