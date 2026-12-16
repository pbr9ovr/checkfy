import { navTitle, type NavId } from '../../shared/nav'
import './pages/pages.css'

/**
 * The frame every page of the shell uses: a section named by its heading. The heading takes focus when
 * the user opens the page, so it has `tabIndex={-1}` and the one id the shell looks for.
 */
export function ShellPage(props: { id: NavId; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className={`shell-page shell-page-${props.id}`} aria-labelledby="shell-page-title">
      <h1 id="shell-page-title" className="shell-page-title" tabIndex={-1}>
        {navTitle(props.id)}
      </h1>
      {props.children}
    </section>
  )
}
