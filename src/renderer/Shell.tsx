import { useEffect, useState } from 'react'
import { COPY, fillCopy } from '../shared/copy'
import { getBridge } from './bridge'
import { ModelPanel } from './models/ModelPanel'
import { ShortcutPanel } from './shortcuts/ShortcutPanel'

export function Shell(): React.JSX.Element {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getAppInfo())
      .then(
        (info) => {
          if (mounted) setVersion(info.version)
        },
        () => {
          // The footer stays empty: the version is a nicety, not something to report.
        }
      )
    return () => {
      mounted = false
    }
  }, [])

  return (
    <main className="shell">
      <h1 className="shell-title">{COPY.app.name}</h1>
      <p className="shell-tagline">{COPY.shell.tagline}</p>
      <ShortcutPanel />
      <ModelPanel />
      <footer className="shell-version">
        {version === null ? null : fillCopy(COPY.shell.version, { version })}
      </footer>
    </main>
  )
}
