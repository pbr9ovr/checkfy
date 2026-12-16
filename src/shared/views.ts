export const VIEW_IDS = ['shell', 'capture'] as const

export type ViewId = (typeof VIEW_IDS)[number]
