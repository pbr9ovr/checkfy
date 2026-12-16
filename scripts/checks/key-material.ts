import { MIN_SECRET_LENGTH } from '../../src/main/providers/credentials'

// Pure rules that recognise key material. Three checks run them: over committed files in `npm test`,
// over a fresh sentinel build, and over the packaged app. A false positive is fixed by narrowing a
// pattern here, with a fixture test, never by skipping a file.

export interface KeyPattern {
  id: string
  pattern: RegExp
}

// Generic key formats, used only for detection. None of them picks a provider.
export const KEY_SHAPED_PATTERNS: readonly KeyPattern[] = [
  { id: 'private-key-pem', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: 'anthropic-style-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { id: 'sk-style-key', pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  { id: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}/g },
  { id: 'tavily-style-key', pattern: /\btvly-[A-Za-z0-9_-]{16,}/g },
  { id: 'aws-access-key-id', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  // One regex per id, so both GitHub forms sit in one alternation.
  { id: 'github-token', pattern: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|github_pat_[A-Za-z0-9_]{22,})/g },
  { id: 'bearer-literal', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/g },
  {
    id: 'key-assignment',
    pattern:
      /\b(?:api[_-]?key|x-api-key|x-subscription-token|access[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][A-Za-z0-9._~+/-]{16,}["']/gi
  }
]

export type KeyFindingKind = 'key-shaped' | 'secret-value' | 'variable-name'

export interface KeyFinding {
  kind: KeyFindingKind
  id: string
  file: string
  offset: number
  preview: string
}

export interface KeyMaterialOptions {
  /** Secret values to look for. A finding names the variable and never copies the value. */
  secrets?: ReadonlyArray<{ name: string; value: string }>
  /** Variable names whose mere presence is a finding. */
  variableNames?: readonly string[]
}

export function maskSecret(match: string): string {
  return `${match.slice(0, 4)}…(${match.length} chars)`
}

function occurrences(text: string, needle: string): number[] {
  const offsets: number[] = []
  let from = 0
  for (let index = text.indexOf(needle, from); index !== -1; index = text.indexOf(needle, from)) {
    offsets.push(index)
    from = index + needle.length
  }
  return offsets
}

export function findKeyMaterial(file: { path: string; text: string }, options: KeyMaterialOptions = {}): KeyFinding[] {
  const findings: KeyFinding[] = []

  for (const { id, pattern } of KEY_SHAPED_PATTERNS) {
    // matchAll clones the regex, so the shared pattern keeps no lastIndex between calls.
    for (const hit of file.text.matchAll(pattern)) {
      findings.push({ kind: 'key-shaped', id, file: file.path, offset: hit.index, preview: maskSecret(hit[0]) })
    }
  }

  for (const { name, value } of options.secrets ?? []) {
    if (value.length < MIN_SECRET_LENGTH) continue
    for (const offset of occurrences(file.text, value)) {
      findings.push({ kind: 'secret-value', id: name, file: file.path, offset, preview: `[value of ${name}]` })
    }
  }

  for (const name of options.variableNames ?? []) {
    if (name === '') continue
    for (const offset of occurrences(file.text, name)) {
      findings.push({ kind: 'variable-name', id: name, file: file.path, offset, preview: name })
    }
  }

  return findings
}

// Mirrors the repository's ignore list, on POSIX paths. `.env.example` is included: it is never shipped.
export const SECRET_FILE_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.env(\..*)?$/,
  /\.(pem|key|p12|pfx|keystore|secret)$/i,
  /(^|\/)credentials[^/]*\.json$/i,
  /(^|\/)secrets\//
]

export function isSecretFilePath(path: string): boolean {
  const posix = path.replace(/\\/g, '/')
  return SECRET_FILE_PATTERNS.some((pattern) => pattern.test(posix))
}

/** One line per finding. It never prints a raw value, so a failing check cannot leak a key into a log. */
export function formatKeyFindings(findings: readonly KeyFinding[]): string {
  return findings.map((finding) => `${finding.file}:${finding.offset} ${finding.kind} ${finding.id} ${finding.preview}`).join('\n')
}
