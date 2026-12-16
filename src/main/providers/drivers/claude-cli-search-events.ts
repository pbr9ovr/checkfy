/**
 * Reads the `stream-json` lines that `claude -p --tools WebSearch` prints, one line at a time. Pure: no process,
 * no I/O. The contract it follows is recorded in docs/claude-cli-search.md.
 *
 * It returns the titles and URLs of the WebSearch tool's own result, or a failure kind. Nothing in a hit comes from
 * the model's prose: text blocks and the final reply are never read for a source. A failure carries only the kind,
 * never the CLI's text, the query or a URL, because that text can hold the user's own words.
 */
import type { SearchHit } from '../../check/adapters'
import { classifyCliError } from './claude-cli-output'

/** The one tool the search call may use. */
export const WEB_SEARCH_TOOL = 'WebSearch'

/** Hits after this many are dropped. The pipeline's `normalizeSearchResults` keeps at most 8 anyway. */
export const MAX_TOOL_HITS = 50

export type SearchStreamFailure = 'unavailable' | 'search-unavailable' | 'rate-limited' | 'bad-response'
export type SearchStreamOutcome = { ok: true; hits: SearchHit[] } | { ok: false; kind: SearchStreamFailure }

export interface SearchStreamReader {
  /** Feeds one line. Returns the outcome as soon as it is known, or null to carry on. */
  line(text: string): SearchStreamOutcome | null
  /** Ends the stream. `exitCode` is the process exit code, or null when a signal ended the process. */
  close(exitCode: number | null): SearchStreamOutcome
}

type JsonObject = Record<string, unknown>

// A failed tool call whose text says the tool itself is off, as opposed to any other failure.
const TOOL_OFF_TEXT = /not (?:enabled|available|allowed)|disabled|permission|denied/i

function fail(kind: SearchStreamFailure): SearchStreamOutcome {
  return { ok: false, kind }
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Own properties only, so a `__proto__` or `constructor` key in the JSON can never stand in for a field.
function field(object: JsonObject, name: string): unknown {
  return Object.hasOwn(object, name) ? object[name] : undefined
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The text of a tool result block's `content`: a string, or the joined `text` of its `{type:'text'}` items. */
function blockText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const parts: string[] = []
  for (const item of content as unknown[]) {
    if (!isPlainObject(item) || field(item, 'type') !== 'text') continue
    const text = field(item, 'text')
    if (typeof text === 'string') parts.push(text)
  }
  return parts.join('\n')
}

/** `{ url, title }` items with a string `url`, in order, appended to `hits` up to the cap. */
function addHits(hits: SearchHit[], items: readonly unknown[]): void {
  for (const item of items) {
    if (hits.length >= MAX_TOOL_HITS) return
    if (!isPlainObject(item)) continue
    const url = field(item, 'url')
    if (typeof url !== 'string') continue
    const title = field(item, 'title')
    hits.push({ url, title: typeof title === 'string' ? title : '', snippet: '' })
  }
}

/** The structured result: `results[]` entries that hold a `content` list. Null when no entry has one. */
function structuredHits(toolUseResult: unknown): SearchHit[] | null {
  if (!isPlainObject(toolUseResult)) return null
  const results = field(toolUseResult, 'results')
  if (!Array.isArray(results)) return null
  const hits: SearchHit[] = []
  let recognised = false
  for (const entry of results as unknown[]) {
    if (!isPlainObject(entry)) continue
    const content = field(entry, 'content')
    if (!Array.isArray(content)) continue
    recognised = true
    addHits(hits, content as unknown[])
  }
  return recognised ? hits : null
}

/**
 * What a known call's `tool_result` block says: the hits, or why there are none. The event's `tool_use_result` is the
 * only source of hits, and only when the event holds that one `tool_result` block, so it cannot belong to another. The
 * block's own text is never read for a source: it carries the inner model's prose, which a web page or the claim can
 * shape, and no rule over the text tells a tool entry from a prose entry. With no `tool_use_result` the answer is
 * `bad-response`.
 */
function readToolResult(block: JsonObject, toolUseResult: unknown, onlyBlock: boolean): SearchStreamOutcome {
  if (field(block, 'is_error') === true) {
    const text = blockText(field(block, 'content'))
    return fail(text !== null && TOOL_OFF_TEXT.test(text) ? 'search-unavailable' : 'bad-response')
  }
  const hits = onlyBlock ? structuredHits(toolUseResult) : null
  return hits === null ? fail('bad-response') : { ok: true, hits }
}

/** The tool list of an `init` event against the one allowed tool; null when it is exactly as wanted. */
function checkTools(tools: unknown): SearchStreamOutcome | null {
  // No usable list means the flags cannot be checked, so the reader fails closed.
  if (!Array.isArray(tools)) return fail('bad-response')
  const names = tools as unknown[]
  if (names.some((name) => name !== WEB_SEARCH_TOOL)) return fail('bad-response')
  return names.length === 0 ? fail('search-unavailable') : null
}

export function createSearchStreamReader(): SearchStreamReader {
  let decided: SearchStreamOutcome | null = null
  let sawEvent = false
  let sawInit = false
  let rateLimitRejected = false
  const searchCalls = new Set<string>()

  function decide(outcome: SearchStreamOutcome): SearchStreamOutcome {
    decided = outcome
    return outcome
  }

  function onInit(event: JsonObject): SearchStreamOutcome | null {
    const problem = checkTools(field(event, 'tools'))
    if (problem !== null) return decide(problem)
    sawInit = true
    return null
  }

  function onAssistant(event: JsonObject): SearchStreamOutcome | null {
    const message = field(event, 'message')
    const content = isPlainObject(message) ? field(message, 'content') : undefined
    if (!Array.isArray(content)) return null
    for (const block of content as unknown[]) {
      if (!isPlainObject(block) || field(block, 'type') !== 'tool_use') continue
      if (field(block, 'name') !== WEB_SEARCH_TOOL) return decide(fail('bad-response'))
      const id = field(block, 'id')
      if (typeof id === 'string') searchCalls.add(id)
    }
    return null
  }

  function onUser(event: JsonObject): SearchStreamOutcome | null {
    if (!sawInit) return null
    const message = field(event, 'message')
    const content = isPlainObject(message) ? field(message, 'content') : undefined
    if (!Array.isArray(content)) return null
    const results = (content as unknown[]).filter(
      (block): block is JsonObject => isPlainObject(block) && field(block, 'type') === 'tool_result'
    )
    for (const block of results) {
      const callId = field(block, 'tool_use_id')
      // A result for a call the reader never saw is ignored: that is what keeps a forged one out.
      if (typeof callId !== 'string' || !searchCalls.has(callId)) continue
      return decide(readToolResult(block, field(event, 'tool_use_result'), results.length === 1))
    }
    return null
  }

  function onRateLimit(event: JsonObject): null {
    const info = field(event, 'rate_limit_info')
    if (isPlainObject(info) && field(info, 'status') === 'rejected') rateLimitRejected = true
    return null
  }

  function onResult(event: JsonObject): SearchStreamOutcome {
    if (field(event, 'is_error') !== true) return decide(fail('bad-response'))
    const kind = classifyCliError(event)
    return decide(fail(kind === 'bad-response' && rateLimitRejected ? 'rate-limited' : kind))
  }

  return {
    line(text: string): SearchStreamOutcome | null {
      if (decided !== null) return decided
      const event = parseJson(text)
      if (!isPlainObject(event)) return null
      sawEvent = true
      const parent = field(event, 'parent_tool_use_id')
      if (parent !== null && parent !== undefined) return null
      switch (field(event, 'type')) {
        case 'system':
          return field(event, 'subtype') === 'init' ? onInit(event) : null
        case 'assistant':
          return onAssistant(event)
        case 'user':
          return onUser(event)
        case 'rate_limit_event':
          return onRateLimit(event)
        case 'result':
          return onResult(event)
        default:
          return null
      }
    },

    close(exitCode: number | null): SearchStreamOutcome {
      if (decided !== null) return decided
      if (rateLimitRejected) return decide(fail('rate-limited'))
      // The program refused or could not start, as `readCliReply` treats it.
      if (!sawEvent && exitCode !== null && exitCode !== 0) return decide(fail('unavailable'))
      return decide(fail('bad-response'))
    }
  }
}

/** Feeds every line of `stdout` (split on a newline, a trailing carriage return stripped), then closes. */
export function readSearchStream(stdout: string, exitCode: number | null): SearchStreamOutcome {
  const reader = createSearchStreamReader()
  for (const text of stdout.split('\n')) {
    const outcome = reader.line(text.endsWith('\r') ? text.slice(0, -1) : text)
    if (outcome !== null) return outcome
  }
  return reader.close(exitCode)
}
