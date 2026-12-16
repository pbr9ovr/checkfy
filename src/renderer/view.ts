import { VIEW_IDS, viewLook, type ViewId, type ViewLook } from '../shared/views'

/** The view named by a `location.hash` such as `#shell`; the shell for anything unknown. */
export function readViewId(hash: string): ViewId {
  const id = hash.startsWith('#') ? hash.slice(1) : hash
  return VIEW_IDS.find((viewId) => viewId === id) ?? 'shell'
}

/** Marks `root` with the look of the view the hash names (`data-look`), which the style sheets key on. */
export function applyViewLook(root: HTMLElement, hash: string): ViewLook {
  const look = viewLook(readViewId(hash))
  root.dataset.look = look
  return look
}
