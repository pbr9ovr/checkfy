export const PALETTE = {
  charcoal: '#14191D',
  offwhite: '#F5F5F2',
  mint: '#43D7B4',
  gray: '#8E8E8E'
} as const

export type PaletteName = keyof typeof PALETTE

export const PALETTE_TOKENS: Record<PaletteName, string> = {
  charcoal: '--color-charcoal',
  offwhite: '--color-offwhite',
  mint: '--color-mint',
  gray: '--color-gray'
}
