import { COPY } from '../../shared/copy'
import type { ShowMessageBox } from '../capture/acknowledge'
import type { ClaimConfirmedHandler } from './claim-flow'

// The temporary hand-off for a confirmed claim: a native message box that says checking is not
// connected yet. The later search-and-model plan replaces it. It keeps no reference to the claim and
// never reads its text. The box is injected, so this module never loads Electron.

export function createClaimStub(showMessageBox: ShowMessageBox): ClaimConfirmedHandler {
  return () => {
    // The box is not awaited: the claim flow never waits on it. A rejection is logged, not left unhandled.
    Promise.resolve(
      showMessageBox({
        type: 'info',
        title: COPY.app.name,
        message: COPY.claim.stubTitle,
        detail: COPY.claim.stubDetail,
        buttons: [COPY.capture.ok],
        noLink: true
      })
    ).catch((error: unknown) => {
      console.error('Showing the claim message failed', error)
    })
  }
}
