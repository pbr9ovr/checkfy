/**
 * Reads what `claude -p --output-format json` printed. Pure: no process, no I/O.
 *
 * It returns the model's reply text UNPARSED (the pipeline's own assessment parser and citation check do all of
 * that) or a failure kind. A failure carries only the kind, never the CLI's text or any field of it: that text can
 * hold the user's own words.
 */

/** The most stdout bytes the adapter will collect. */
export const CLI_OUTPUT_MAX_BYTES = 1_048_576

export type CliReplyFailure = 'unavailable' | 'rate-limited' | 'bad-response'
export type CliReply = { ok: true; text: string } | { ok: false; kind: CliReplyFailure }

type JsonObject = Record<string, unknown>

// The CLI prints one of these, with exit code 1, when no login is stored (`subtype` still says "success").
const NOT_SIGNED_IN_TEXT = /not logged in|please run \/login|invalid api key|authentication/i

function fail(kind: CliReplyFailure): CliReply {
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

/** The result envelope in the output, or null when there is none. */
function findEnvelope(stdout: string): JsonObject | null {
  const parsed = parseJson(stdout.trim())
  if (Array.isArray(parsed)) {
    for (let i = parsed.length - 1; i >= 0; i--) {
      const event: unknown = parsed[i]
      if (isPlainObject(event) && field(event, 'type') === 'result') return event
    }
    return null
  }
  if (!isPlainObject(parsed)) return null
  const type = field(parsed, 'type')
  return type === undefined || type === 'result' ? parsed : null
}

/** Why a result envelope with `is_error: true` failed: not signed in, rate limited, or something else. */
export function classifyCliError(envelope: Record<string, unknown>): CliReplyFailure {
  const status = field(envelope, 'api_error_status')
  const text = field(envelope, 'result')
  if (field(envelope, 'api_error') === 'no_credential' || status === 401 || status === 403) return 'unavailable'
  if (typeof text === 'string' && NOT_SIGNED_IN_TEXT.test(text)) return 'unavailable'
  if (status === 429) return 'rate-limited'
  return 'bad-response'
}

/** `exitCode` is the process exit code, or null when the process was ended by a signal. */
export function readCliReply(stdout: string, exitCode: number | null): CliReply {
  const envelope = findEnvelope(stdout)
  if (envelope === null) {
    // The program ran and refused, or could not start: the user is told to run `claude`, which shows why.
    return fail(exitCode !== null && exitCode !== 0 ? 'unavailable' : 'bad-response')
  }
  if (field(envelope, 'is_error') === true) return fail(classifyCliError(envelope))
  const text = field(envelope, 'result')
  if (exitCode !== 0 || typeof text !== 'string' || text.trim() === '') return fail('bad-response')
  return { ok: true, text }
}
