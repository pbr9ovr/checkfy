import { useEffect } from 'react'
import { COPY } from '../shared/copy'
import { CaptureOverlay } from './capture/CaptureOverlay'
import { ClaimReview } from './claim/ClaimReview'
import { AnalysisView } from './result/AnalysisView'
import { CheckStatusView } from './result/CheckStatusView'
import { ResultPopup } from './result/ResultPopup'
import { Shell } from './shell/Shell'
import { readViewId } from './view'

export function App(): React.JSX.Element {
  useEffect(() => {
    document.title = COPY.app.name
  }, [])

  switch (readViewId(location.hash)) {
    case 'shell':
      return <Shell />
    case 'capture':
      return <CaptureOverlay />
    case 'claim-review':
      return <ClaimReview />
    case 'analysis':
      return <AnalysisView />
    case 'check-status':
      return <CheckStatusView />
    case 'result-popup':
      return <ResultPopup />
  }
}
