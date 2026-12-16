// Pure module: no Node imports. It is also imported by renderer test code (see tsconfig.web.json).

export interface WordingRule {
  id: string
  group: 'probability' | 'verdict'
  pattern: RegExp
  reason: string
}

export interface WordingViolation {
  ruleId: string
  match: string
  index: number
}

const PROBABILITY_REASON = 'CHECKFY rates evidence support, not the chance that a claim holds.'
const VERDICT_REASON = 'CHECKFY does not rule on a claim; it rates the evidence found.'

export const BANNED_WORDING: readonly WordingRule[] = [
  {
    id: 'probability',
    group: 'probability',
    pattern: /\b(?:probability|probabilities)\b/i,
    reason: PROBABILITY_REASON
  },
  {
    id: 'probable',
    group: 'probability',
    pattern: /\b(?:probable|probably|improbable)\b/i,
    reason: PROBABILITY_REASON
  },
  {
    id: 'likely',
    group: 'probability',
    pattern: /\b(?:likely|unlikely|likelihood)\b/i,
    reason: PROBABILITY_REASON
  },
  {
    id: 'chance',
    group: 'probability',
    pattern: /\b(?:chance|chances)\b/i,
    reason: PROBABILITY_REASON
  },
  { id: 'odds', group: 'probability', pattern: /\bodds\b/i, reason: PROBABILITY_REASON },
  {
    id: 'percent',
    group: 'probability',
    pattern: /\b(?:percent|percentage)\b/i,
    reason: PROBABILITY_REASON
  },
  { id: 'percent-sign', group: 'probability', pattern: /%/i, reason: PROBABILITY_REASON },
  {
    id: 'confidence',
    group: 'probability',
    pattern: /\b(?:confidence|confident)\b/i,
    reason: PROBABILITY_REASON
  },
  { id: 'true', group: 'verdict', pattern: /\b(?:true|untrue)\b/i, reason: VERDICT_REASON },
  { id: 'truth', group: 'verdict', pattern: /\b(?:truth|truthful)\b/i, reason: VERDICT_REASON },
  {
    id: 'false',
    group: 'verdict',
    pattern: /\b(?:false|falsehood)\b/i,
    reason: VERDICT_REASON
  },
  { id: 'verdict', group: 'verdict', pattern: /\bverdict\b/i, reason: VERDICT_REASON },
  { id: 'fake', group: 'verdict', pattern: /\bfake\b/i, reason: VERDICT_REASON },
  { id: 'hoax', group: 'verdict', pattern: /\bhoax\b/i, reason: VERDICT_REASON },
  { id: 'debunk', group: 'verdict', pattern: /\b(?:debunk|debunked)\b/i, reason: VERDICT_REASON },
  { id: 'misleading', group: 'verdict', pattern: /\bmisleading\b/i, reason: VERDICT_REASON },
  { id: 'lie', group: 'verdict', pattern: /\b(?:lie|lies)\b/i, reason: VERDICT_REASON },
  {
    id: 'is-correct',
    group: 'verdict',
    pattern: /\bis\s+(?:correct|incorrect|accurate|inaccurate|right|wrong)\b/i,
    reason: VERDICT_REASON
  }
]

/**
 * The one phrase that names a banned word on purpose: the caption under every category label. It
 * is allowed only as these exact characters; it is the category caption in `COPY`.
 */
export const ALLOWED_PHRASES = ['Evidence support, not probability of truth'] as const

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Replaces each allowed phrase with spaces of the same length, so the indexes of other hits stay right.
// Case-sensitive, and only when no lowercase letter follows: "...of truthful" is still caught.
function withoutAllowedPhrases(text: string): string {
  return ALLOWED_PHRASES.reduce(
    (masked, phrase) =>
      masked.replace(new RegExp(`${escapeForRegExp(phrase)}(?![a-z])`, 'g'), (found) =>
        ' '.repeat(found.length)
      ),
    text
  )
}

export function findBannedWording(text: string): WordingViolation[] {
  const violations: WordingViolation[] = []
  const scanned = withoutAllowedPhrases(text)
  for (const rule of BANNED_WORDING) {
    // A fresh global RegExp per call: a stored pattern's lastIndex must never leak between calls.
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
    for (const hit of scanned.matchAll(new RegExp(rule.pattern.source, flags))) {
      violations.push({ ruleId: rule.id, match: hit[0], index: hit.index })
    }
  }
  return violations.sort((a, b) => a.index - b.index)
}

export function collectCopyStrings(
  copy: unknown,
  path = ''
): Array<{ path: string; text: string }> {
  if (typeof copy === 'string') {
    return [{ path, text: copy }]
  }
  if (Array.isArray(copy)) {
    return copy.flatMap((item, i) => collectCopyStrings(item, `${path}[${i}]`))
  }
  if (typeof copy === 'object' && copy !== null) {
    return Object.entries(copy).flatMap(([key, value]) =>
      collectCopyStrings(value, path === '' ? key : `${path}.${key}`)
    )
  }
  throw new Error(`COPY leaf at ${path === '' ? '<root>' : path} is not a string`)
}
