import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import {
  MODEL_OPTIONS,
  isModelOptionId,
  isSelectableModelId,
  type ModelOptionId,
  type ModelSelectionState,
  type SelectModelResult
} from '../../shared/model-options'
import type { SettingsStore } from '../settings-store'

export const INVALID_MODEL_ID_MESSAGE = 'model:select: invalid model id'

export interface ModelSelection {
  list(): ModelSelectionState
  select(id: unknown): SelectModelResult
  selectedModelId(): ModelOptionId
}

/**
 * The rule that only an enabled option can be chosen. The renderer disables the other options, but
 * the renderer is untrusted, so this is where they are refused.
 */
export function createModelSelection(deps: {
  settings: Pick<SettingsStore, 'get' | 'update'>
}): ModelSelection {
  const { settings } = deps

  // A store that bypassed its validator may hold an id that cannot be chosen; the default stands in.
  function selectedModelId(): ModelOptionId {
    const stored = settings.get().modelId
    return isSelectableModelId(stored) ? stored : CHECKFY_DEFAULT_MODEL_ID
  }

  function list(): ModelSelectionState {
    return { options: MODEL_OPTIONS, selectedId: selectedModelId() }
  }

  function select(id: unknown): SelectModelResult {
    // A throw means a bug or an untrusted sender, so nothing is saved.
    if (!isModelOptionId(id)) throw new Error(INVALID_MODEL_ID_MESSAGE)
    if (!isSelectableModelId(id)) return { ok: false, reason: 'not-available', state: list() }
    // The store keeps the value in memory when the write fails, so this does not throw for a valid id.
    settings.update({ modelId: id })
    return { ok: true, state: list() }
  }

  return { list, select, selectedModelId }
}
