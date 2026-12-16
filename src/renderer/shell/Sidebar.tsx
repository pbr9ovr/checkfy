import { COPY } from '../../shared/copy'
import { NAV_ITEMS, type NavGroup, type NavId } from '../../shared/nav'

function entries(group: NavGroup, current: NavId, onSelect: (id: NavId) => void): React.JSX.Element[] {
  return NAV_ITEMS.filter((item) => item.group === group).map(({ id }) => (
    <li key={id}>
      <button
        type="button"
        className="sidebar-item"
        aria-current={id === current ? 'page' : undefined}
        onClick={() => onSelect(id)}
      >
        {COPY.nav.labels[id]}
      </button>
    </li>
  ))
}

/** The sidebar: the app name, the main entries, and the bottom entries pushed to the foot. */
export function Sidebar(props: { current: NavId; onSelect(id: NavId): void }): React.JSX.Element {
  return (
    <nav className="sidebar" aria-label={COPY.nav.label}>
      <div className="sidebar-brand">
        <span className="sidebar-mark" aria-hidden="true" />
        {COPY.app.name}
      </div>
      <ul className="sidebar-list sidebar-main">{entries('main', props.current, props.onSelect)}</ul>
      <ul className="sidebar-list sidebar-bottom">{entries('bottom', props.current, props.onSelect)}</ul>
    </nav>
  )
}
