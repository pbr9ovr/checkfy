// The latest check, held in memory only. One `ResultState` lives in a closure variable: this module
// keeps no list and writes nothing (History saves finished results separately), so a new check drops the
// previous result.

import type { ResultState } from '../../shared/result'
import type { CheckEvent } from '../check/check-service'

export interface LatestResult {
  get(): ResultState
  /**
   * Applies one check event. Returns `true` when it changed the state: every `started`, the
   * `progress` of the check that is running (it sets the stage), and the `finished` of that check.
   * A `progress` or `finished` for any other check (a replaced check ends as `cancelled` after the
   * newer `started`), while idle or already finished, or a second `finished` for the same check,
   * changes nothing and returns `false`. A `finished` event is never read as progress.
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
      if (event.type === 'progress') {
        state = { phase: 'checking', started: state.started, stage: event.payload.stage }
        return true
      }
      state = { phase: 'finished', result: event.payload }
      return true
    }
  }
}
