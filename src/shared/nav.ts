import { COPY } from './copy'

// The sidebar entries of the CHECKFY window. `NAV_IDS` is the full order of the finished sidebar; `NAV_ITEMS`
// lists only the entries that have a page today, in that same order. No Node or DOM APIs: `src/shared` is
// compiled by both the node and the web projects.

export const NAV_IDS = [
  'home',
  'check-text',
  'check-url',
  'screenshot',
  'history',
  'settings',
  'help',
  'about'
] as const

export type NavId = (typeof NAV_IDS)[number]

/** `main` entries sit at the top of the sidebar, `bottom` entries at its foot. */
export type NavGroup = 'main' | 'bottom'

export interface NavItem {
  readonly id: NavId
  readonly group: NavGroup
  /** True for an entry that starts a check: Home shows it as a quick entry. */
  readonly startsCheck: boolean
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', group: 'main', startsCheck: false },
  { id: 'check-text', group: 'main', startsCheck: true },
  { id: 'check-url', group: 'main', startsCheck: true },
  { id: 'screenshot', group: 'main', startsCheck: true },
  { id: 'history', group: 'main', startsCheck: false },
  { id: 'settings', group: 'main', startsCheck: false },
  { id: 'help', group: 'bottom', startsCheck: false },
  { id: 'about', group: 'bottom', startsCheck: false }
]

export const HOME_NAV_ID: NavId = 'home'

/** The heading of a page: the app name for Home, the sidebar label for every other page. */
export function navTitle(id: NavId): string {
  return id === HOME_NAV_ID ? COPY.app.name : COPY.nav.labels[id]
}

/**
 * What is wrong with a list of sidebar entries, one sentence each, in a fixed order: a repeated id, an
 * order that differs from `NAV_IDS`, a `main` entry after a `bottom` one, and no Home entry.
 */
export function navItemsProblems(items: readonly NavItem[]): string[] {
  const problems: string[] = []

  const seen = new Set<NavId>()
  const repeated = new Set<NavId>()
  for (const { id } of items) {
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  for (const id of repeated) problems.push(`duplicate entry: ${id}`)

  for (let i = 1; i < items.length; i++) {
    const before = items[i - 1]!
    const after = items[i]!
    if (NAV_IDS.indexOf(after.id) < NAV_IDS.indexOf(before.id)) {
      problems.push(`${after.id} comes after ${before.id}, but NAV_IDS lists it first`)
    }
  }

  let sawBottom = false
  for (const { id, group } of items) {
    if (group === 'bottom') sawBottom = true
    else if (sawBottom) problems.push(`main entry ${id} comes after a bottom entry`)
  }

  if (!seen.has(HOME_NAV_ID)) problems.push('there is no home entry')
  return problems
}
