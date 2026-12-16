import { useId } from 'react'
import { COPY } from '../../../shared/copy'
import { NAV_ITEMS, type NavId } from '../../../shared/nav'
import type { ShellPageProps } from '../pages'
import { ShellPage } from '../ShellPage'
import { useShortcutStatus } from '../useShortcutStatus'

// The hint under each quick entry; only the entries that start a check have one.
const HINTS: Readonly<Partial<Record<NavId, string>>> = COPY.nav.hints

/**
 * Home: what CHECKFY does, whether Ctrl+Shift+F9 works right now, and a quick entry for every page that
 * starts a check. A shortcut that is not active shows a plain message, never a category.
 */
export function HomePage({ navigate }: ShellPageProps): React.JSX.Element {
  const status = useShortcutStatus()
  const entriesTitleId = useId()
  const quickEntries = NAV_ITEMS.filter((item) => item.startsCheck)

  return (
    <ShellPage id="home">
      <div className="home-intro">
        <p className="home-tagline">{COPY.shell.tagline}</p>
        <p className="home-explanation">{COPY.home.explanation}</p>
      </div>
      {status === null ? null : status.primary.state === 'active' ? (
        <p className="home-shortcut">{COPY.home.shortcutHint}</p>
      ) : (
        <>
          <p className="home-shortcut home-shortcut-inactive" role="status">
            {COPY.home.shortcutInactive}
          </p>
          <button
            type="button"
            className="home-open-settings page-secondary"
            onClick={() => navigate('settings')}
          >
            {COPY.home.openSettings}
          </button>
        </>
      )}
      {quickEntries.length === 0 ? null : (
        <section className="home-entries" aria-labelledby={entriesTitleId}>
          <h2 id={entriesTitleId} className="home-entries-title">
            {COPY.home.startTitle}
          </h2>
          <div className="home-entry-list">
            {quickEntries.map(({ id }) => (
              <button key={id} type="button" className="home-entry" onClick={() => navigate(id)}>
                <span className="home-entry-label">{COPY.nav.labels[id]}</span>
                <span className="home-entry-hint">{HINTS[id]}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </ShellPage>
  )
}
