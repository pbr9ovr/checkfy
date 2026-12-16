// The saved-check format that main, the preload bridge and the History page share. Pure types
// and functions: no Node or DOM APIs, because this file is compiled by both projects.

import type { CroppedCapture } from './capture'
import { categoryOf, EVIDENCE_CATEGORIES, type EvidenceCategory } from './category'
import { findCheckResultProblems, type CheckResult } from './check'
import { CLAIM_MAX_LENGTH, isClaimSource, type ClaimSource, type ClaimTextProblem } from './claim'
import { shortenText } from './result'

/** The `version` of every saved check and of the index. */
export const HISTORY_FORMAT_VERSION = 1

/** The page size the History page asks for. */
export const HISTORY_PAGE_SIZE = 50

/** The most summaries one list call returns. */
export const HISTORY_PAGE_MAX = 100

/** The most characters of a claim a summary holds. */
export const HISTORY_SUMMARY_CLAIM_MAX = 160

/**
 * A saved check's id: the save time in epoch milliseconds, zero-padded to 13 digits, a dash, then
 * 8 lowercase hex characters. Sorting ids as strings sorts them by save time. An id is also a
 * file name, so this pattern is what keeps path parts out.
 */
export const HISTORY_ID_PATTERN = /^\d{13}-[0-9a-f]{8}$/

/**
 * The most citations one side of a saved check holds. A summary counts them, so a check with more
 * could not be listed again after the index was read back.
 */
const SUMMARY_COUNT_MAX = 100

export interface HistoryScreenshot {
  readonly width: number
  readonly height: number
}

/** One saved check, as it is written to its own file. */
export interface HistoryEntry {
  readonly version: 1
  readonly id: string
  /** ISO 8601. */
  readonly savedAt: string
  readonly category: EvidenceCategory
  /** The scrubbed result the check produced. Its rating is never shown. */
  readonly result: CheckResult
  /** `null` for a text or URL check, and for a screenshot check whose image could not be saved. */
  readonly screenshot: HistoryScreenshot | null
}

/** What a list row needs: no rating, explanation, citation or image. */
export interface HistorySummary {
  readonly id: string
  readonly savedAt: string
  readonly source: ClaimSource
  readonly category: EvidenceCategory
  /** Cut to `HISTORY_SUMMARY_CLAIM_MAX`. */
  readonly claim: string
  readonly supportingCount: number
  readonly contradictingCount: number
  readonly hasScreenshot: boolean
}

export interface HistoryListRequest {
  /** Only summaries with an id before this one. `null` starts at the newest. */
  readonly before: string | null
  readonly limit: number
}

export interface HistoryPage {
  readonly entries: readonly HistorySummary[]
  readonly hasMore: boolean
  /** True when the list was rebuilt, or entries were dropped, because a file was damaged. */
  readonly recovered: boolean
  /** True when the latest save failed and no save has worked since. */
  readonly lastSaveFailed: boolean
}

export type HistoryListResult =
  | { readonly ok: true; readonly page: HistoryPage }
  | { readonly ok: false; readonly reason: 'unreadable' }

export type HistoryImage = CroppedCapture

export type HistoryGetResult =
  | { readonly ok: true; readonly entry: HistoryEntry; readonly image: HistoryImage | null }
  | { readonly ok: false; readonly reason: 'not-found' | 'damaged' | 'unreadable' }

export type HistoryActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'failed' }

export type HistoryRecheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      /** `'superseded'`: another review opened while the saved check was being read, so nothing was opened. */
      readonly reason: 'not-found' | 'damaged' | 'unreadable' | 'superseded' | ClaimTextProblem
    }

/** Pushed to the History page when the list changed. */
export interface HistoryChanged {
  readonly kind: 'added' | 'deleted' | 'cleared'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isIsoTime(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export function isHistoryId(value: unknown): value is string {
  return typeof value === 'string' && HISTORY_ID_PATTERN.test(value)
}

const LIST_REQUEST_KEYS: readonly string[] = ['before', 'limit']

/**
 * Validates a list request that came from the renderer, which is untrusted. Returns a fresh
 * object, or `null` for anything that is not exactly `{ before, limit }`.
 */
export function parseHistoryListRequest(value: unknown): HistoryListRequest | null {
  if (!isPlainObject(value)) return null
  if (Object.keys(value).some((key) => !LIST_REQUEST_KEYS.includes(key))) return null
  if (!Object.hasOwn(value, 'before') || !Object.hasOwn(value, 'limit')) return null
  const { before, limit } = value
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > HISTORY_PAGE_MAX) {
    return null
  }
  if (before !== null && !isHistoryId(before)) return null
  return { before, limit }
}

export function summarizeHistoryEntry(entry: HistoryEntry): HistorySummary {
  return {
    id: entry.id,
    savedAt: entry.savedAt,
    source: entry.result.source,
    category: entry.category,
    claim: shortenText(entry.result.claim, HISTORY_SUMMARY_CLAIM_MAX),
    supportingCount: entry.result.supporting.length,
    contradictingCount: entry.result.contradicting.length,
    hasScreenshot: entry.screenshot !== null
  }
}

function isCitationShape(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value.id === 'string' &&
    typeof value.url === 'string' &&
    typeof value.title === 'string' &&
    typeof value.snippet === 'string'
  )
}

function isCitationList(value: unknown): boolean {
  return Array.isArray(value) && value.every(isCitationShape)
}

/** The shape of a `CheckResult`, field by field. `findCheckResultProblems` runs only on this. */
function findResultShapeProblems(result: unknown): string[] {
  if (!isPlainObject(result)) return ['result must be an object']
  const problems: string[] = []
  for (const name of [
    'checkId',
    'claim',
    'source',
    'status',
    'explanation',
    'reasoning',
    'finishedAt'
  ]) {
    if (typeof result[name] !== 'string') problems.push(`result.${name} must be a string`)
  }
  if (result.rating !== null && typeof result.rating !== 'number') {
    problems.push('result.rating must be a number or null')
  }
  if (result.modelId !== null && typeof result.modelId !== 'string') {
    problems.push('result.modelId must be a string or null')
  }
  for (const name of ['supporting', 'contradicting']) {
    if (!isCitationList(result[name])) {
      problems.push(`result.${name} must be a list of citations with a string id, url, title and snippet`)
    }
  }
  return problems
}

function findScreenshotProblems(screenshot: unknown, source: unknown): string[] {
  if (screenshot === null) return []
  if (source !== 'screenshot') return ['a screenshot is only saved for a screenshot check']
  if (
    !isPlainObject(screenshot) ||
    !isPositiveInteger(screenshot.width) ||
    !isPositiveInteger(screenshot.height)
  ) {
    return ['screenshot must be null or a width and height of positive whole numbers']
  }
  return []
}

/**
 * One message per broken invariant of a saved check; `[]` for a valid one. It never throws,
 * whatever `value` is: a file read from disk is untrusted.
 */
export function findHistoryEntryProblems(value: unknown): string[] {
  if (!isPlainObject(value)) return ['entry must be an object']
  const problems: string[] = []

  if (value.version !== HISTORY_FORMAT_VERSION) {
    problems.push(`version must be ${HISTORY_FORMAT_VERSION}`)
  }
  if (!isHistoryId(value.id)) problems.push('id is not a history id')
  if (!isIsoTime(value.savedAt)) problems.push('savedAt must be an ISO 8601 time')

  const shapeProblems = findResultShapeProblems(value.result)
  problems.push(...shapeProblems)
  if (shapeProblems.length > 0) return problems

  const result = value.result as CheckResult
  problems.push(...findCheckResultProblems(result))
  for (const name of ['supporting', 'contradicting'] as const) {
    if (result[name].length > SUMMARY_COUNT_MAX) {
      problems.push(`result.${name} must hold at most ${SUMMARY_COUNT_MAX} citations`)
    }
  }

  if (result.claim.length < 1 || result.claim.length > CLAIM_MAX_LENGTH || result.claim.trim() === '') {
    problems.push(`claim must be 1 to ${CLAIM_MAX_LENGTH} characters of text`)
  }

  const expected = categoryOf(result)
  if (expected === null) {
    problems.push(`a ${result.status} result is not a saved check`)
  } else if (value.category !== expected) {
    problems.push(`category must be ${expected}`)
  }

  problems.push(...findScreenshotProblems(value.screenshot, result.source))
  return problems
}

/** One message per broken invariant of a summary in the index; `[]` for a valid one. */
export function findHistorySummaryProblems(value: unknown): string[] {
  if (!isPlainObject(value)) return ['summary must be an object']
  const problems: string[] = []

  if (!isHistoryId(value.id)) problems.push('id is not a history id')
  if (!isIsoTime(value.savedAt)) problems.push('savedAt must be an ISO 8601 time')
  if (!isClaimSource(value.source)) problems.push('source is not one of the claim sources')
  if (!(EVIDENCE_CATEGORIES as readonly unknown[]).includes(value.category)) {
    problems.push('category is not one of the evidence categories')
  }
  if (
    typeof value.claim !== 'string' ||
    value.claim.length < 1 ||
    value.claim.length > HISTORY_SUMMARY_CLAIM_MAX
  ) {
    problems.push(`claim must be 1 to ${HISTORY_SUMMARY_CLAIM_MAX} characters`)
  }
  for (const name of ['supportingCount', 'contradictingCount']) {
    const count = value[name]
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > SUMMARY_COUNT_MAX
    ) {
      problems.push(`${name} must be a whole number from 0 to ${SUMMARY_COUNT_MAX}`)
    }
  }
  if (typeof value.hasScreenshot !== 'boolean') problems.push('hasScreenshot must be true or false')
  return problems
}
