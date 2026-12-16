import {
  AdapterError,
  type AssessmentRequest,
  type ModelAdapter,
  type SearchAdapter,
  type SearchHit,
  type SearchOptions
} from './adapters'

interface PendingBehaviour {
  pending: true
  /** Never settle, even on abort: proves the pipeline's own stage timer. */
  ignoreAbort?: boolean
}

type SearchBehaviour = { hits: SearchHit[] } | { error: unknown } | PendingBehaviour

type ModelBehaviour =
  | { output: string | ((request: AssessmentRequest) => string) }
  | { error: unknown }
  | PendingBehaviour

function waitForAbort<T>(signal: AbortSignal, ignoreAbort: boolean | undefined): Promise<T> {
  return new Promise<T>((_resolve, reject) => {
    if (ignoreAbort) return
    const abort = (): void => reject(new AdapterError('aborted', 'Request aborted'))
    if (signal.aborted) {
      abort()
      return
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** A search adapter that answers from `behaviour` and records every call before settling. */
export function createFakeSearchAdapter(
  behaviour: SearchBehaviour,
  providerId = 'fake-search',
  options: { withoutSnippets?: boolean } = {}
): SearchAdapter & { readonly calls: Array<{ query: string; options: SearchOptions }> } {
  const calls: Array<{ query: string; options: SearchOptions }> = []
  return {
    providerId,
    ...(options.withoutSnippets === true ? { withoutSnippets: true } : {}),
    calls,
    search(query, searchOptions) {
      calls.push({ query, options: searchOptions })
      if ('pending' in behaviour) return waitForAbort(searchOptions.signal, behaviour.ignoreAbort)
      if ('error' in behaviour) return Promise.reject(behaviour.error)
      return Promise.resolve(behaviour.hits)
    }
  }
}

/** A model adapter that answers from `behaviour` and records every call before settling. */
export function createFakeModelAdapter(
  behaviour: ModelBehaviour,
  providerId = 'fake-model'
): ModelAdapter & { readonly calls: AssessmentRequest[] } {
  const calls: AssessmentRequest[] = []
  return {
    providerId,
    calls,
    assess(request, options) {
      calls.push(request)
      if ('pending' in behaviour) return waitForAbort(options.signal, behaviour.ignoreAbort)
      if ('error' in behaviour) return Promise.reject(behaviour.error)
      const { output } = behaviour
      return Promise.resolve(typeof output === 'function' ? output(request) : output)
    }
  }
}
