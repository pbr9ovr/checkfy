export const VIEW_IDS = [
  'shell',
  'capture',
  'claim-review',
  'analysis',
  'check-status',
  'result-popup'
] as const

export type ViewId = (typeof VIEW_IDS)[number]

export type ViewLook = 'glass' | 'plain'

/**
 * The views that keep the solid charcoal window. The capture overlay paints the frozen screenshot
 * the user selects from: frosting it would hide that content, and an open motion would shift the
 * frame under the pointer. Every other view, including one added later, is glass.
 */
export const PLAIN_VIEWS: readonly ViewId[] = ['capture']

export function viewLook(view: ViewId): ViewLook {
  return PLAIN_VIEWS.includes(view) ? 'plain' : 'glass'
}
