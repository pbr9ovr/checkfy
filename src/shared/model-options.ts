// The AI model options main and the renderer both read. Pure: no Node or DOM APIs,
// because this file is compiled by both projects.
import { CHECKFY_DEFAULT_MODEL_ID } from './check'
import { COPY } from './copy'

/** The three options, in the order the panel lists them. Only the first works today. */
export const MODEL_OPTION_IDS = [
  CHECKFY_DEFAULT_MODEL_ID,
  'paid-provider',
  'byo-api-credentials'
] as const

export type ModelOptionId = (typeof MODEL_OPTION_IDS)[number]

export interface ModelOption {
  readonly id: ModelOptionId
  readonly label: string
  readonly enabled: boolean
  readonly statusNote: string
}

export const MODEL_OPTIONS: readonly ModelOption[] = Object.freeze([
  Object.freeze({
    id: CHECKFY_DEFAULT_MODEL_ID,
    label: COPY.models.defaultLabel,
    enabled: true,
    statusNote: COPY.models.defaultNote
  }),
  Object.freeze({
    id: 'paid-provider',
    label: COPY.models.paidLabel,
    enabled: false,
    statusNote: COPY.models.paidNote
  }),
  Object.freeze({
    id: 'byo-api-credentials',
    label: COPY.models.byoLabel,
    enabled: false,
    statusNote: COPY.models.byoNote
  })
] satisfies ModelOption[])

export function isModelOptionId(value: unknown): value is ModelOptionId {
  return MODEL_OPTION_IDS.some((id) => id === value)
}

/** True only for an id whose option is enabled. */
export function isSelectableModelId(value: unknown): value is ModelOptionId {
  return MODEL_OPTIONS.some((option) => option.enabled && option.id === value)
}

export interface ModelSelectionState {
  readonly options: readonly ModelOption[]
  readonly selectedId: ModelOptionId
}

export type SelectModelResult =
  | { ok: true; state: ModelSelectionState }
  | { ok: false; reason: 'not-available'; state: ModelSelectionState }
