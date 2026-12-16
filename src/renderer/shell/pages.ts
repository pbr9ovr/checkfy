import type { NavId } from '../../shared/nav'
import { AboutPage } from './pages/AboutPage'
import { CheckTextPage } from './pages/CheckTextPage'
import { CheckUrlPage } from './pages/CheckUrlPage'
import { HelpPage } from './pages/HelpPage'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { ScreenshotPage } from './pages/ScreenshotPage'
import { SettingsPage } from './pages/SettingsPage'

/** What the shell hands every page: a way to open another one. */
export interface ShellPageProps {
  navigate(id: NavId): void
}

/** The page of each sidebar entry. A test keeps this table and `NAV_ITEMS` in step. */
export const SHELL_PAGES: { readonly [K in NavId]?: (props: ShellPageProps) => React.JSX.Element } = {
  home: HomePage,
  'check-text': CheckTextPage,
  'check-url': CheckUrlPage,
  screenshot: ScreenshotPage,
  history: HistoryPage,
  settings: SettingsPage,
  help: HelpPage,
  about: AboutPage
}
