import { release as osRelease } from 'node:os'
import { PALETTE } from '../shared/palette'
import type { ViewLook } from '../shared/views'
import { windowsBuildFromRelease } from './shortcuts/print-screen-setting'

/** The first Windows 11 build with the acrylic window material (22H2). */
export const ACRYLIC_FIRST_BUILD = 22621

export type WindowMaterial = 'acrylic' | 'none'

/** Acrylic from build 22621; anything else, an unreadable release included, gets no material. */
export function windowMaterialFor(release: string): WindowMaterial {
  const build = windowsBuildFromRelease(release)
  return build !== null && build >= ACRYLIC_FIRST_BUILD ? 'acrylic' : 'none'
}

let current: WindowMaterial | null = null

/** The material of this machine. The release is read once per process. */
export function currentWindowMaterial(release: () => string = osRelease): WindowMaterial {
  current ??= windowMaterialFor(release())
  return current
}

/**
 * The window options that make up a look. Glass on a build with the material has no background
 * colour, so the material shows through the page; every other case is a solid charcoal window.
 */
export function windowLookOptions(
  look: ViewLook,
  material: WindowMaterial
): { backgroundColor?: string; backgroundMaterial?: 'acrylic' } {
  if (look === 'glass' && material === 'acrylic') return { backgroundMaterial: 'acrylic' }
  return { backgroundColor: PALETTE.charcoal }
}
