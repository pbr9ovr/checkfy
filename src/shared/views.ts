export const VIEW_IDS = ['shell'] as const

export type ViewId = (typeof VIEW_IDS)[number]
