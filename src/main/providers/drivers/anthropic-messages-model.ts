import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import { AdapterError, type AssessmentRequest, type ModelAdapter } from '../../check/adapters'
import { ASSESSMENT_JSON_SCHEMA, ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserMessage } from '../../check/prompt'
import type { ModelProviderConfig } from '../config'
import type { HttpFetch } from './http'

// Every message below is fixed text plus an HTTP status at most. It never holds the URL, a header, the request
// body, the reply text or the message of a caught error: the SDK's own messages can echo request details.

function unauthorized(status: number | undefined): AdapterError {
  return new AdapterError('unauthorized', `Provider refused the credential${statusText(status)}`, status)
}

function statusText(status: number | undefined): string {
  return status === undefined ? '' : ` (HTTP ${status})`
}

/**
 * Turns whatever the SDK threw into an `AdapterError`, most specific first. Only called on the SDK call itself:
 * the reply is read outside the try, so an `AdapterError` from reading it is never mapped a second time.
 */
function mapSdkError(error: unknown, signal: AbortSignal): AdapterError {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return unauthorized(error.status)
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AdapterError('rate-limited', `Provider rate limit reached${statusText(error.status)}`, error.status)
  }
  if (signal.aborted || error instanceof Anthropic.APIUserAbortError) {
    return new AdapterError('aborted', 'Request aborted')
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AdapterError('network', 'Network request failed')
  }
  if (error instanceof Anthropic.APIError) {
    return new AdapterError('http', `Provider request failed${statusText(error.status)}`, error.status)
  }
  return new AdapterError('bad-response', 'Provider request failed unexpectedly')
}

/**
 * The text of a finished reply. `stop_reason` is read before `content`: a refusal is HTTP 200, and a reply cut off
 * by the token limit holds half a JSON document. Thinking and fallback blocks are not text and are skipped.
 */
function readReply(message: Anthropic.Beta.BetaMessage): string {
  if (message?.stop_reason === 'refusal') throw new AdapterError('refused', 'Provider declined to answer')
  if (message?.stop_reason === 'max_tokens') {
    throw new AdapterError('bad-response', 'Provider reply was cut off by the token limit')
  }
  // The SDK does not validate a 200 body, so a wrong endpoint or a proxy page can arrive here.
  if (!Array.isArray(message?.content)) throw new AdapterError('bad-response', 'Provider answer was not a message')

  let text = ''
  for (const block of message.content) {
    if (block.type === 'text') text += block.text
  }
  if (text.trim() === '') throw new AdapterError('bad-response', 'Provider reply held no text')
  return text
}

// The headers a request may carry out of this driver. The SDK merges the environment variable
// `ANTHROPIC_CUSTOM_HEADERS` into every request after its own credential header, and no client option switches that
// off, so a person's own token or a corporate gateway header could replace the key from the credential source or ride
// along to the configured endpoint. The fetch wrapper sees the merged result, so it keeps only these names and sets
// the credential again from the key it was given.
const FORWARDED_HEADERS = /^(?:accept|content-type|anthropic-version|anthropic-beta|user-agent|x-stainless-[a-z0-9-]+)$/

// The SDK passes the URL as a string, because this client has no middleware that builds a Request. Redirects are
// refused, as in http.ts, so the key header never follows a redirect to another host.
function sdkFetch(fetch: HttpFetch, apiKey: string): NonNullable<ClientOptions['fetch']> {
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const headers = new Headers()
    for (const [name, value] of new Headers(init?.headers).entries()) {
      if (FORWARDED_HEADERS.test(name)) headers.set(name, value)
    }
    headers.set('authorization', `Bearer ${apiKey}`)
    return fetch(url, { ...init, headers, redirect: 'error' })
  }
}

export function createAnthropicMessagesModelAdapter(
  config: ModelProviderConfig,
  deps: { apiKey: string | null; fetch: HttpFetch; maxRetries?: number }
): ModelAdapter {
  const { apiKey } = deps
  if (apiKey === null) throw new Error('anthropic-messages: missing credential')

  // Never `new Anthropic()` with no arguments: it would look for a key in the environment and on disk, which
  // bypasses the main-process credential source. The explicit key makes the SDK read no other credential
  // variable; `sdkFetch` closes the one it still reads (`ANTHROPIC_CUSTOM_HEADERS`).
  // `logLevel: 'off'` keeps it from logging, whatever the environment asks for.
  const client = new Anthropic({
    apiKey,
    baseURL: config.endpoint,
    fetch: sdkFetch(deps.fetch, apiKey),
    maxRetries: deps.maxRetries ?? 1,
    logLevel: 'off'
  })

  return {
    providerId: config.id,
    async assess(request: AssessmentRequest, options: { signal: AbortSignal }): Promise<string> {
      let message: Anthropic.Beta.BetaMessage
      try {
        message = await client.beta.messages.create(
          {
            model: config.model,
            max_tokens: config.maxOutputTokens,
            system: ASSESSMENT_SYSTEM_PROMPT,
            messages: [{ role: 'user', content: buildAssessmentUserMessage(request) }],
            // The model's own default is medium; the explicit value keeps the cost of a check from changing silently.
            output_config: { effort: 'medium', format: { type: 'json_schema', schema: ASSESSMENT_JSON_SCHEMA } },
            // If the first real call is rejected with a 400 that names this beta header or `fallbacks`, delete these
            // two lines and record it in the pull request. Every other part of the driver stays.
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default'
          },
          { signal: options.signal }
        )
      } catch (error) {
        throw mapSdkError(error, options.signal)
      }
      return readReply(message)
    }
  }
}
