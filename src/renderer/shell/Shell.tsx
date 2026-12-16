import { useEffect, useRef, useState } from 'react'
import { HOME_NAV_ID, type NavId } from '../../shared/nav'
import { TitleBar } from '../TitleBar'
import { CheckActivity } from './CheckActivity'
import { SHELL_PAGES } from './pages'
import { HomePage } from './pages/HomePage'
import { Sidebar } from './Sidebar'
import './shell.css'

/**
 * The CHECKFY window: a sidebar beside the page the user opened. The page is React state, not the hash,
 * so the window keeps `#shell`. Opening a page moves focus to its heading; the first render takes none.
 */
export function Shell(): React.JSX.Element {
  const [page, setPage] = useState<NavId>(HOME_NAV_ID)
  const shownPage = useRef(page)

  useEffect(() => {
    if (shownPage.current === page) return
    shownPage.current = page
    document.getElementById('shell-page-title')?.focus()
  }, [page])

  // Every sidebar entry has a page (the pages test says so); Home is the answer for one that does not.
  const Page = SHELL_PAGES[page] ?? HomePage

  return (
    <div className="shell">
      <TitleBar />
      <Sidebar current={page} onSelect={setPage} />
      <main className="shell-main">
        <CheckActivity />
        <Page navigate={setPage} />
      </main>
    </div>
  )
}
