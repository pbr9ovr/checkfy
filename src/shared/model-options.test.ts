import { describe, expect, it } from 'vitest'
import { findBannedWording } from '../../scripts/checks/wording-rules'
import { CHECKFY_DEFAULT_MODEL_ID } from './check'
import { COPY } from './copy'
import {
  MODEL_OPTIONS,
  MODEL_OPTION_IDS,
  isModelOptionId,
  isSelectableModelId
} from './model-options'

describe('MODEL_OPTION_IDS', () => {
  it('are checkfy-default, paid-provider and byo-api-credentials, in that order, and the first equals CHECKFY_DEFAULT_MODEL_ID', () => {
    expect([...MODEL_OPTION_IDS]).toEqual([
      'checkfy-default',
      'paid-provider',
      'byo-api-credentials'
    ])
    expect(MODEL_OPTION_IDS[0]).toBe(CHECKFY_DEFAULT_MODEL_ID)
  })
})

describe('MODEL_OPTIONS', () => {
  it('has one frozen entry per id with its COPY label and note', () => {
    expect(Object.isFrozen(MODEL_OPTIONS)).toBe(true)
    expect(MODEL_OPTIONS.map((option) => option.id)).toEqual([...MODEL_OPTION_IDS])
    for (const option of MODEL_OPTIONS) {
      expect(Object.isFrozen(option)).toBe(true)
    }
    expect(MODEL_OPTIONS.map((option) => [option.label, option.statusNote])).toEqual([
      [COPY.models.defaultLabel, COPY.models.defaultNote],
      [COPY.models.paidLabel, COPY.models.paidNote],
      [COPY.models.byoLabel, COPY.models.byoNote]
    ])
  })

  it('enables only checkfy-default', () => {
    expect(MODEL_OPTIONS.filter((option) => option.enabled).map((option) => option.id)).toEqual([
      CHECKFY_DEFAULT_MODEL_ID
    ])
  })

  it('has labels and notes free of banned wording', () => {
    for (const option of MODEL_OPTIONS) {
      expect(findBannedWording(option.label)).toEqual([])
      expect(findBannedWording(option.statusNote)).toEqual([])
    }
  })
})

describe('isSelectableModelId', () => {
  it('accepts checkfy-default only', () => {
    expect(isSelectableModelId('checkfy-default')).toBe(true)
    for (const value of ['paid-provider', 'byo-api-credentials', 'nope', '', null, 1, {}]) {
      expect(isSelectableModelId(value)).toBe(false)
    }
  })
})

describe('isModelOptionId', () => {
  it('accepts the three ids only', () => {
    for (const id of MODEL_OPTION_IDS) {
      expect(isModelOptionId(id)).toBe(true)
    }
    for (const value of ['nope', '', 'Checkfy-Default', null, undefined, 1, {}, []]) {
      expect(isModelOptionId(value)).toBe(false)
    }
  })
})
