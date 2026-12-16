export const VIEW_IDS = ['shell', 'capture', 'claim-review'] as const

export type ViewId = (typeof VIEW_IDS)[number]
