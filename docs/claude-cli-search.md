# Claude CLI web search: the event contract

Gate result: PASSED

## 1. CLI version and date

Recorded on 16 Dec 2026 with Claude Code **2.1.347** on Windows 11, signed in with the user's own login. A good run gave a top-level `user` event with a `tool_result` for the `WebSearch` `tool_use`. That event holds both a structured `tool_use_result.results[].content[]` list of `{title, url}` and a `Links: [...]` line in its text, so the gate passes. Only the structured list is read (R5); the text is not. Two good runs were made (tool result after 6.9 s, whole run 15.9 s, in the run that was timed). The tool result arrives about 7 s in, and the model then writes its prose for another 5 to 9 s. The driver ends the program at the tool result, so that prose is never written.

## 2. The exact command line

```
claude -p --output-format stream-json --verbose --tools WebSearch --allowedTools WebSearch
       --permission-prompts none --no-session-persistence --disable-slash-commands --strict-mcp-config
       [--model <name>]
```

The prompt goes to stdin (`buildClaudeCliSearchPrompt`), never into an argument. The program runs in an empty temp folder.

| Flag | Why |
|---|---|
| `-p` | Print mode: one prompt, no screen. |
| `--output-format stream-json` | One JSON event per line, as it happens. The reader can decide on the tool result without waiting for the end. |
| `--verbose` | Print mode refuses `stream-json` without it ("When using --print, --output-format=stream-json requires --verbose"). |
| `--tools WebSearch` | The tool list is exactly `["WebSearch"]`: no file access, no shell. The `init` event shows it. |
| `--allowedTools WebSearch` | The one tool may run without a prompt. |
| `--permission-prompts none` | Nobody answers a permission prompt: anything that would ask is denied. A run in print mode never hangs on a prompt. Accepted by 2.1.347. |
| `--no-session-persistence` | Nothing is saved to disk. |
| `--disable-slash-commands` | No skills or commands. |
| `--strict-mcp-config` | With no MCP config named, no MCP server loads (`mcp_servers` is `[]`). |
| `--model <name>` | Only when the configuration names a model. Added after the flags above. |

`--bare` is never used: it also skips the keychain and sign-in reads, which breaks a login-based run.

The model call (`CLAUDE_CLI_FLAGS`) uses `--output-format json --tools ""` and prints one final envelope with no `init`. With `--verbose` added it prints one JSON array whose first entry is `init` with `"tools":[]`; the live test `model-tools-off` uses that to prove the model call has no tool. That case runs without a login, so it costs nothing, and it is the one place where the test adds a flag (`--verbose`) to the model driver's flags.

## 3. The event sequence

For a good run, in order (ids are placeholders in the fixtures; real ids are `toolu_…` and `srvtoolu_…`):

1. `system`/`init`
   ```json
   {"type":"system","subtype":"init","tools":["WebSearch"],"mcp_servers":[],"claude_code_version":"2.1.347","permissionMode":"default","apiKeySource":"none"}
   ```
2. `assistant`, the search call:
   ```json
   {"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"tool_use","id":"toolu_FIXTURE_1","name":"WebSearch","input":{"query":"The Eiffel Tower is about 330 metres tall.","mode":"standard"}}]}}
   ```
3. `rate_limit_event`:
   ```json
   {"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour"}}
   ```
4. `user`, the tool result. It has two parts that hold the same links:
   ```json
   {"type":"user","parent_tool_use_id":null,
    "message":{"content":[{"type":"tool_result","tool_use_id":"toolu_FIXTURE_1",
      "content":"Web search results for query: \"…\"\n\nLinks: [{\"title\":\"Eiffel Tower\",\"url\":\"https://…\"},…]\n\n<summary prose written by a second model>\n\nREMINDER: …"}]},
    "tool_use_result":{"query":"…","results":[{"tool_use_id":"srvtoolu_FIXTURE_1","content":[{"title":"Eiffel Tower","url":"https://…"}, …19 items]},"<the same summary prose>"],"durationSeconds":4.27,"searchCount":1}}
   ```
5. Two more `system` events (the scrubbed fixtures keep only `{"type":"system"}` for them), then an `assistant` event with a `thinking` block (kept as `{"type":"thinking"}`), then an `assistant` text block (prose with markdown links).
6. `result`:
   ```json
   {"type":"result","subtype":"success","is_error":false,"result":"<prose>","num_turns":2,"terminal_reason":"completed","permission_denials":[]}
   ```

Everything after step 4 is not needed. The prose in steps 4 to 6 is written by a model and is never read as a source.

The text part of step 4 is the CLI's own rendering of the result, and it is not a source either. It is `Web search results for query: "<query>"`, a blank line, a `Links: ` line, then the summary prose and a reminder. The CLI writes the query raw between the quotes: a recorded query that itself held quotes gave a header of `""…""`, and a quote or a line break in a query is not escaped. Every `results` entry is added to the text in order, and the CLI's schema (`WebSearchOutput.results`) allows a string entry, the inner model's prose, in any position. So a prose entry can start with `Links: `, and no rule over the lines of the text tells it from the tool's own line.

Not signed in (run with an empty `CLAUDE_CONFIG_DIR` and no `ANTHROPIC_*` variable; free, exit code 1):

```json
{"type":"system","subtype":"init","tools":["WebSearch"],…}
{"type":"assistant","parent_tool_use_id":null,"error":"authentication_failed","api_error":"no_credential","message":{"content":[{"type":"text","text":"Not logged in · Please run /login"}]}}
{"type":"result","subtype":"success","is_error":true,"api_error":"no_credential","api_error_status":null,"result":"Not logged in · Please run /login","num_turns":1,"terminal_reason":"api_error","permission_denials":[]}
```

`subtype` says "success" even then, so it tells nothing. `is_error` and `api_error` do.

## 4. The fields CHECKFY reads

| Event | Field | Used for |
|---|---|---|
| any | `type`, `parent_tool_use_id` | Only top-level events (null or absent parent) count. |
| `system`/`init` | `tools` | Must be exactly `WebSearch`. |
| `assistant` | `message.content[]` `type`, `name`, `id` | A `tool_use` named `WebSearch` with a string `id` is a known search call. |
| `user` | `message.content[]` `type`, `tool_use_id`, `is_error`, `content` | The `tool_result` of a known call. `content` is read only for its text when `is_error` is true, to tell a tool that is switched off from any other failure. It is never a source of hits. |
| `user` | `tool_use_result.results[].content[]` `url`, `title` | The only source of hits when the event has `tool_use_result`. |
| `rate_limit_event` | `rate_limit_info.status` | `rejected` is noted. |
| `result` | `is_error`, `api_error`, `api_error_status`, `result` | Failure kind. The text is only matched, never shown. |

Nothing else is read. A field is read only as an own property of the parsed object.

## 5. The parsing contract (R1 to R8)

`claude-cli-search-events.ts` implements this. The fixtures were run through a literal reading of these rules, and each gives the outcome listed in section 7.

- **R1. Unusable lines.** A line that is not a JSON object is skipped. It is never trusted, and it never fails a run on its own. Fields are read with `Object.hasOwn` only.
- **R2. Top-level events only.** Only events whose `parent_tool_use_id` is null or absent count.
- **R3. The `init` event.** `system`/`init` sets the tool list. If `tools` has any name other than `WebSearch`, the result is `bad-response`: the flags did not take hold, so the reader fails closed. If `tools` lacks `WebSearch`, the result is `search-unavailable`. A `tool_result` seen before `init` is ignored.
- **R4. The `assistant` event.** Each `tool_use` block named `WebSearch` with a string `id` adds that id to the known search calls. A `tool_use` of any other name gives `bad-response`. Text blocks are ignored.
- **R5. The tool result.** The first `user` event whose `message.content[]` holds a `tool_result` with a known `tool_use_id` decides the outcome.
  - `is_error === true` gives `search-unavailable` when its text matches `/not (?:enabled|available|allowed)|disabled|permission|denied/i`, and `bad-response` otherwise.
  - **The structured result, when the event has `tool_use_result`.** It is then the only source. It is read only when the event holds exactly one `tool_result` block; with several, it cannot be tied to the known one and the result is `bad-response`. The array is `tool_use_result.results`. For each entry that is an object with an array `content`, each item that is an object with a string `url` becomes `{ url, title: <string or ''>, snippet: '' }`. String entries (the summary prose) are skipped. When `tool_use_result` is present but is not an object with a `results` array holding at least one such entry, the result is `bad-response`: the text is never tried instead.
  - **The text of the block is never a source.** Its `Links: ` line, and every other line of it, are ignored (see section 3 for why no line of it can be trusted). An event with no `tool_use_result` therefore gives `bad-response`.
  - If the structured result does not give a list, the result is `bad-response`.
  - On success the reader returns `{ ok: true, hits }`. `hits` may be `[]`, which means zero results. At most 50 hits are kept.
  - A `tool_result` with an unknown `tool_use_id` is ignored. This is what keeps a forged tool result out.
- **R6. A rejected rate limit.** A `rate_limit_event` with `rate_limit_info.status === 'rejected'` is noted.
- **R7. The `result` event.** With `is_error === true`, it gives the same classification the model driver uses (`classifyCliError`): `unavailable` for `no_credential`, status 401 or 403, or the not-signed-in text; `rate-limited` for status 429. When that gives `bad-response` and a rejected rate limit was noted, the result is `rate-limited`. With no error and no search result yet, it gives `bad-response`: the model answered without searching.
- **R8. The stream ends undecided.** At close the result is `rate-limited` if one was noted; else `unavailable` if no event was ever parsed and the exit code was non-zero (the program refused or could not start); else `bad-response`.

## 6. The error mapping

| Reader kind | `AdapterError` kind and fixed message | Check status and copy |
|---|---|---|
| CLI not found (before any spawn) | `unavailable` 'Claude CLI was not found' | `not-configured`, `COPY.check.status.claudeCliSetup` |
| spawn refused (EINVAL, planLaunch refused) | `unavailable` 'Claude CLI could not be started' | `not-configured`, `claudeCliSetup` |
| `unavailable` (not signed in) | `unavailable` 'Claude CLI is not signed in or not ready' | `not-configured`, `claudeCliSetup` |
| `search-unavailable` | `search-unavailable` 'Claude CLI web search is not available' | `search-failed`, `COPY.check.status.claudeCliSearchUnavailable` |
| `rate-limited` | `rate-limited` 'Claude CLI rate limit reached' | the stage's failed status (`search-failed` / `model-failed`), `COPY.check.status.rateLimited` |
| `bad-response` | `bad-response` 'Claude CLI search answer was not usable' | `search-failed`, existing search-failed copy |
| own timer fires | `timeout` 'Claude CLI timed out' | `timeout`, timeout copy |
| output over 1 MiB | `bad-response` 'Claude CLI output was too large' | `search-failed`, existing copy |
| abort | `aborted` 'Request aborted' | `cancelled` (user Cancel: `cancelledByUser` copy) |
| zero results (`hits: []`) | no error | `no-results` (the other plan shows it as Not enough evidence) |

Every message is fixed text. None holds the query, a URL or anything the program printed.

## 7. The fixtures

All are under `src/main/providers/drivers/fixtures/claude-cli-search/`, one JSON event per line. They are scrubbed: each event keeps only an allowlist of fields (so no working folder, session id, account detail or socket path), and every `toolu_…` and `srvtoolu_…` id becomes a numbered placeholder, the same one wherever the id appears.

**Recorded** from the live test (real output, scrubbed):

| File | Outcome by the contract |
|---|---|
| `good.jsonl` | `{ ok: true }`, 19 hits, each `snippet: ''` |
| `not-signed-in.jsonl` | `unavailable` |

**Constructed by hand** from the recorded shapes, because a real run cannot be made to give them on demand:

| File | What it is | Outcome |
|---|---|---|
| `links-text-only.jsonl` | `good` with `tool_use_result` removed, so only the `Links:` line of the text is left | `bad-response`: the text alone is never a source |
| `no-results.jsonl` | the live `few-or-no-results` run **still returned 10 links** (unrelated pages), so zero results was never seen live. Built from that run with `results:[{…,"content":[]}]` and `Links: []`, with its header written as the CLI writes it (the query raw between quotes) | `{ ok: true, hits: [] }` |
| `prose-citation.jsonl` | `good`, plus a text block before the call and a `result` text that both name `https://invented.example/proof`, and a forged `user` `tool_result` for an unknown id carrying `https://forged.example/a`, placed before the real one | the same 19 URLs as `good`; no hit holds either host |
| `malformed.jsonl` | a non-JSON line, then a `tool_result` whose `tool_use_result` is the string `"oops"` and whose content has no `Links:` line | `bad-response` |
| `search-unavailable.jsonl` | `init` with `tools: []` | `search-unavailable` |
| `tool-error.jsonl` | a `tool_result` with `is_error: true` and "Web search is not enabled for this organization" | `search-unavailable` |
| `rate-limited.jsonl` | `rate_limit_event` `rejected`, then a `result` with `is_error: true` and `api_error_status: 429` | `rate-limited` |
| `extra-tool.jsonl` | `init` with `tools: ["WebSearch","WebFetch"]` | `bad-response` |
| `no-search.jsonl` | `init`, assistant text, a successful `result` and no tool call | `bad-response` |

The live `few-or-no-results` stream itself is not kept: it holds ten unrelated third-party links. The `tool-error` message and the `rate-limited` result text are made up (no real run gave either), so they pin the reading rules, not the CLI's wording.

No fixture holds `C:\\Users`, `session_id`, `uuid`, `credential_expires_at`, `usageScopes` or `messaging_socket_path`. The live test also fails if its own scrubbed output holds one.

## 8. What the tool does not return

The tool returns **no snippet and no date**. Every item is exactly `{title, url}`. So the retrieved set is an id, a title and a URL, and `snippet` is `''`. If a later CLI returns a per-result text field, it is mapped to `snippet` and recorded here.

## 9. The search model may reword the query

The search call is made by a model that is told to search for the query unchanged, but it may change it. In the recorded runs the model kept the claim as it was for `good`. For `few-or-no-results` it put the query in quotes, and an earlier probe saw "Eiffel Tower height metres" for the same claim. This is fine: its only input is the confirmed claim and fixed text, and only what the tool returns becomes a source.

## 10. How to re-record

```
CHECKFY_LIVE_CLAUDE=1 CHECKFY_RECORD_DIR=<abs dir> npx vitest run src/main/providers/drivers/claude-cli-search.live.test.ts
```

Windows only. The cases `good`, `few-or-no-results` and `adapter` spend a web search each; `not-signed-in` and `model-tools-off` cost nothing. `CHECKFY_RECORD_DIR` must be an absolute folder outside the repository: the scrubbed stream of each case is written there as `<case>.jsonl`, and a person copies the files they want into the fixtures folder. A raw capture is never written. Add `--reporter=verbose` to see the elapsed times each case logs (the default reporter hides the output of a passing test).
