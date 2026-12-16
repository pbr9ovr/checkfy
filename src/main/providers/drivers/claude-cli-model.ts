import { AdapterError, type AssessmentRequest, type ModelAdapter } from '../../check/adapters'
import { ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserMessage } from '../../check/prompt'
import { CLAUDE_MODEL_NAME_PATTERN, type ModelProviderConfig } from '../config'
import { readCliReply } from './claude-cli-output'
import { callClaudeCli, type CliOutputReader, type ClaudeCliDeps } from './claude-cli-process'

// Existing imports of these types from this file keep working.
export type { ClaudeChild, ClaudeCliDeps, SpawnFn } from './claude-cli-process'

// Runs the installed `claude -p` once per check, on the user's own login instead of an API key. The program is
// given the prompt on stdin, no tools at all and an empty folder to run in, so the model only reasons over the
// search results it is handed. It returns the reply text UNPARSED: the pipeline's own parser, citation check and
// rating do all the rest.
//
// Every message below is fixed text. It never holds the claim, the prompt, what the program printed, a path or
// the message of a caught error, and this driver never logs.

/** The flags that never change. Nothing the user wrote and nothing from the search results can reach them. */
export const CLAUDE_CLI_FLAGS: readonly string[] = [
  '-p',
  '--output-format',
  'json',
  // An empty list switches every tool off: no web search, no file access, no shell.
  '--tools',
  '',
  '--no-session-persistence',
  '--disable-slash-commands',
  // With no MCP config named, this loads no MCP server.
  '--strict-mcp-config'
]

// The bare mode is not used: it also skips the keychain and sign-in reads, which would break a login-based run.

const DEFAULT_TIMEOUT_MS = 55_000

/** The model call has no line reader: the whole stdout is one result envelope, read when the program closes. */
const MODEL_READER: CliOutputReader<string> = {
  close(stdout, exitCode) {
    const reply = readCliReply(stdout, exitCode)
    if (reply.ok) return { kind: 'done', value: reply.text }
    const error =
      reply.kind === 'unavailable'
        ? new AdapterError('unavailable', 'Claude CLI is not signed in or not ready')
        : reply.kind === 'rate-limited'
          ? new AdapterError('rate-limited', 'Claude CLI rate limit reached')
          : new AdapterError('bad-response', 'Claude CLI answer was not usable')
    return { kind: 'fail', error }
  }
}

export function createClaudeCliModelAdapter(
  config: Pick<ModelProviderConfig, 'id' | 'model'>,
  deps: ClaudeCliDeps = {}
): ModelAdapter {
  if (config.model !== '' && !CLAUDE_MODEL_NAME_PATTERN.test(config.model)) throw new Error('claude-cli: invalid model name')

  const flags = config.model === '' ? [...CLAUDE_CLI_FLAGS] : [...CLAUDE_CLI_FLAGS, '--model', config.model]

  return {
    providerId: config.id,
    // `async`, so a failure while building the prompt is a rejection, as it was before the shared runner.
    async assess(request: AssessmentRequest, options: { signal: AbortSignal }): Promise<string> {
      const prompt = ASSESSMENT_SYSTEM_PROMPT + '\n\n' + buildAssessmentUserMessage(request)
      return callClaudeCli({ flags, prompt, signal: options.signal, timeoutMs: DEFAULT_TIMEOUT_MS, reader: MODEL_READER }, deps)
    }
  }
}
