import { VIEW_IDS, type ViewId } from '../shared/views'

/** The view named by a `location.hash` such as `#shell`; the shell for anything unknown. */
export function readViewId(hash: string): ViewId {
  const id = hash.startsWith('#') ? hash.slice(1) : hash
  return VIEW_IDS.find((viewId) => viewId === id) ?? 'shell'
}
