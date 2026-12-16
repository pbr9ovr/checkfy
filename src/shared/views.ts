export const VIEW_IDS = ['shell', 'capture', 'claim-review', 'analysis', 'check-status'] as const

export type ViewId = (typeof VIEW_IDS)[number]
