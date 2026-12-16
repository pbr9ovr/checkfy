import { describe, expect, it } from 'vitest'
import { CLI_OUTPUT_MAX_BYTES, type CliReplyFailure, readCliReply } from './claude-cli-output'

const SENTINEL = 'SENTINEL-CLAIM-TEXT-the-moon-is-cheese'

function envelope(fields: Record<string, unknown>): string {
  return JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, ...fields })
}

function failure(kind: CliReplyFailure): { ok: false; kind: CliReplyFailure } {
  return { ok: false, kind }
}

describe('CLI_OUTPUT_MAX_BYTES', () => {
  it('caps collected stdout at 1 MiB', () => {
    expect(CLI_OUTPUT_MAX_BYTES).toBe(1_048_576)
  })
})

describe('readCliReply: success', () => {
  it('returns a plain text reply', () => {
    expect(readCliReply(envelope({ result: 'Looks fine.' }), 0)).toEqual({ ok: true, text: 'Looks fine.' })
  })

  it('returns a fenced JSON reply byte for byte, unparsed and unfiltered', () => {
    const reply = '```json\n{"supporting":["r9"],"explanation":"see https://evil.example/x [r9]"}\n```\n'
    expect(readCliReply(envelope({ result: reply }), 0)).toEqual({ ok: true, text: reply })
  })

  it('keeps the reply as given, with its own surrounding whitespace', () => {
    expect(readCliReply(envelope({ result: '  \n answer \n' }), 0)).toEqual({ ok: true, text: '  \n answer \n' })
  })

  it('takes the last result event of an array form', () => {
    const events = [
      { type: 'system', subtype: 'init' },
      { type: 'result', subtype: 'success', is_error: false, result: 'first' },
      { type: 'assistant', message: 'ignored' },
      { type: 'result', subtype: 'success', is_error: false, result: 'last' },
      { type: 'system', subtype: 'note' }
    ]
    expect(readCliReply(JSON.stringify(events), 0)).toEqual({ ok: true, text: 'last' })
  })

  it('tolerates whitespace and newlines around the JSON', () => {
    expect(readCliReply(`\r\n  ${envelope({ result: 'ok' })}  \n\n`, 0)).toEqual({ ok: true, text: 'ok' })
  })

  it('accepts an envelope with no type field', () => {
    expect(readCliReply(JSON.stringify({ is_error: false, result: 'untyped' }), 0)).toEqual({
      ok: true,
      text: 'untyped'
    })
  })

  it('accepts an envelope with no is_error field', () => {
    expect(readCliReply(JSON.stringify({ type: 'result', result: 'no flag' }), 0)).toEqual({
      ok: true,
      text: 'no flag'
    })
  })
})

describe('readCliReply: the CLI reports an error', () => {
  const NOT_SIGNED_IN = {
    type: 'result',
    subtype: 'success',
    is_error: true,
    api_error: 'no_credential',
    api_error_status: null,
    result: 'Not logged in · Please run /login',
    total_cost_usd: 0
  }

  it('maps the verified not-signed-in envelope (exit 1) to unavailable', () => {
    expect(readCliReply(JSON.stringify(NOT_SIGNED_IN), 1)).toEqual(failure('unavailable'))
  })

  it('maps no_credential to unavailable whatever the text says', () => {
    expect(readCliReply(envelope({ is_error: true, api_error: 'no_credential', result: 'something else' }), 1)).toEqual(
      failure('unavailable')
    )
  })

  it.each([
    ['Not logged in · Please run /login'],
    ['Invalid API key · Please run /login'],
    ['Please run /login'],
    ['Authentication failed']
  ])('maps the text %j to unavailable when api_error is absent', (result) => {
    expect(readCliReply(envelope({ is_error: true, result }), 1)).toEqual(failure('unavailable'))
  })

  it.each([401, 403])('maps api_error_status %i to unavailable', (status) => {
    expect(readCliReply(envelope({ is_error: true, api_error_status: status, result: 'denied' }), 1)).toEqual(
      failure('unavailable')
    )
  })

  it('maps api_error_status 429 to rate-limited', () => {
    expect(readCliReply(envelope({ is_error: true, api_error_status: 429, result: 'slow down' }), 1)).toEqual(
      failure('rate-limited')
    )
  })

  it('maps any other is_error to bad-response', () => {
    const other = envelope({ is_error: true, api_error: 'overloaded', api_error_status: 529, result: 'busy' })
    expect(readCliReply(other, 1)).toEqual(failure('bad-response'))
  })

  it('maps is_error with no result text and no codes to bad-response', () => {
    expect(readCliReply(envelope({ is_error: true }), 1)).toEqual(failure('bad-response'))
  })

  it('still reports the error when the exit code is 0', () => {
    expect(readCliReply(JSON.stringify(NOT_SIGNED_IN), 0)).toEqual(failure('unavailable'))
    expect(readCliReply(envelope({ is_error: true, api_error_status: 429 }), 0)).toEqual(failure('rate-limited'))
  })

  it('reads the error from the last result event of an array form', () => {
    const events = [
      { type: 'result', is_error: false, result: 'early' },
      { ...NOT_SIGNED_IN, type: 'result' }
    ]
    expect(readCliReply(JSON.stringify(events), 1)).toEqual(failure('unavailable'))
  })
})

describe('readCliReply: an envelope that is not a usable success', () => {
  it('rejects a non-error envelope with a non-zero exit code', () => {
    expect(readCliReply(envelope({ result: 'fine' }), 1)).toEqual(failure('bad-response'))
  })

  it('rejects a non-error envelope when the process was ended by a signal', () => {
    expect(readCliReply(envelope({ result: 'fine' }), null)).toEqual(failure('bad-response'))
  })

  it.each([
    ['missing', undefined],
    ['a number', 42],
    ['null', null],
    ['an object', { text: 'x' }],
    ['empty', ''],
    ['blank', '   ']
  ])('rejects a result that is %s', (_label, result) => {
    const body = result === undefined ? envelope({}) : envelope({ result })
    expect(readCliReply(body, 0)).toEqual(failure('bad-response'))
  })

  it('rejects an array with no result event', () => {
    const events = [{ type: 'system', subtype: 'init' }, { type: 'assistant' }]
    expect(readCliReply(JSON.stringify(events), 0)).toEqual(failure('bad-response'))
    expect(readCliReply(JSON.stringify(events), 1)).toEqual(failure('unavailable'))
  })

  it('does not take a non-result object as the envelope', () => {
    expect(readCliReply(JSON.stringify({ type: 'assistant', result: 'x' }), 0)).toEqual(failure('bad-response'))
  })
})

describe('readCliReply: no envelope at all', () => {
  it.each([
    [''],
    ['   \n'],
    ['Please run /login'],
    ['{not json'],
    ['[1,2]'],
    ['"text"'],
    ['null'],
    ['42'],
    ['[]']
  ])('for %j: exit 1 is unavailable, exit 0 or a signal is bad-response', (stdout) => {
    expect(readCliReply(stdout, 1)).toEqual(failure('unavailable'))
    expect(readCliReply(stdout, 127)).toEqual(failure('unavailable'))
    expect(readCliReply(stdout, 0)).toEqual(failure('bad-response'))
    expect(readCliReply(stdout, null)).toEqual(failure('bad-response'))
  })
})

describe('readCliReply: failures carry only a kind', () => {
  it('returns exactly { ok: false, kind } with nothing else', () => {
    const results = [
      readCliReply(envelope({ is_error: true, api_error: 'no_credential', result: SENTINEL }), 1),
      readCliReply(envelope({ is_error: true, api_error_status: 429, result: SENTINEL }), 1),
      readCliReply(envelope({ is_error: true, api_error: 'overloaded', result: SENTINEL }), 1),
      readCliReply(envelope({ result: SENTINEL }), 1),
      readCliReply(envelope({ result: 7, note: SENTINEL }), 0),
      readCliReply(SENTINEL, 1),
      readCliReply(SENTINEL, 0)
    ]
    for (const r of results) {
      expect(r.ok).toBe(false)
      expect(Object.keys(r).sort()).toEqual(['kind', 'ok'])
      expect(JSON.stringify(r)).not.toContain(SENTINEL)
    }
  })
})

describe('readCliReply: hostile keys', () => {
  it('ignores a __proto__ key inside the JSON', () => {
    const raw = '{"type":"result","is_error":false,"__proto__":{"is_error":true,"api_error":"no_credential"},"result":"ok"}'
    expect(readCliReply(raw, 0)).toEqual({ ok: true, text: 'ok' })
    expect(({} as Record<string, unknown>).is_error).toBeUndefined()
  })

  it('does not read result from a constructor key', () => {
    const raw = '{"type":"result","is_error":false,"constructor":{"result":"smuggled"}}'
    expect(readCliReply(raw, 0)).toEqual(failure('bad-response'))
  })

  it('does not read is_error or api_error from the prototype chain', () => {
    const raw = '{"type":"result","__proto__":{"is_error":true},"result":"fine"}'
    expect(readCliReply(raw, 0)).toEqual({ ok: true, text: 'fine' })
  })
})
