import { useEffect, useState } from 'react'
import { COPY, fillCopy } from '../../../shared/copy'
import { getBridge } from '../../bridge'
import { ShellPage } from '../ShellPage'

/** About: what CHECKFY is, what stays on this computer, and the version main reports. */
export function AboutPage(): React.JSX.Element {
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
          // The version line stays empty: the version is a nicety, not something to report.
        }
      )
    return () => {
      mounted = false
    }
  }, [])

  return (
    <ShellPage id="about">
      <p className="about-tagline">{COPY.shell.tagline}</p>
      <p className="about-description">{COPY.about.description}</p>
      <p className="about-privacy">{COPY.about.privacy}</p>
      <p className="about-version">
        {version === null ? null : fillCopy(COPY.shell.version, { version })}
      </p>
    </ShellPage>
  )
}
