import { useEffect, useRef, useState } from 'react'
import { categoryOf } from '../../shared/category'
import type { CheckResult } from '../../shared/check'
import { COPY } from '../../shared/copy'
import { getBridge } from '../bridge'
import { TitleBar } from '../TitleBar'
import { AnalysisContent } from './AnalysisContent'
import './result.css'

type Loaded = { kind: 'loading' } | { kind: 'none' } | { kind: 'finished'; result: CheckResult }

/**
 * The "Full analysis" window: its own title bar (the window is frameless) above the latest check result,
 * with its citations as links that open in the default browser through the main process. The result is
 * read once, on mount: main closes this window when a new check starts, so there is nothing to subscribe
 * to. The body of a finished check is `AnalysisContent`, which the History page shows too.
 */
export function AnalysisView(): React.JSX.Element {
  return (
    <>
      <TitleBar />
      <AnalysisBody />
    </>
  )
}

function AnalysisBody(): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getResultState())
      .then((state) => {
        if (!mountedRef.current) return
        setLoaded(
          state.phase === 'finished' ? { kind: 'finished', result: state.result } : { kind: 'none' }
        )
      })
      .catch(() => {
        if (mountedRef.current) setLoaded({ kind: 'none' })
      })
    return () => {
      mountedRef.current = false
    }
  }, [])

  if (loaded.kind === 'loading') {
    return <main className="analysis" aria-busy="true" />
  }

  if (loaded.kind === 'none') {
    return (
      <main className="analysis">
        <p>{COPY.result.noResult}</p>
      </main>
    )
  }

  const { result } = loaded
  const category = categoryOf(result)

  // The presenter never opens this window for a failure, but a failure has no category: show its
  // message and no label.
  if (category === null) {
    return (
      <main className="analysis" aria-labelledby="analysis-title">
        <h1 id="analysis-title">{COPY.result.failedTitle}</h1>
        <p role="alert">{result.explanation}</p>
      </main>
    )
  }

  return (
    <main className="analysis" aria-labelledby="analysis-title">
      <h1 id="analysis-title">{COPY.result.analysisTitle}</h1>
      <AnalysisContent result={result} category={category} headingLevel={2} />
    </main>
  )
}
