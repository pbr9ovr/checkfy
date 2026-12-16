// "The user confirmed this claim" as a value. Main process only: the renderer and the preload never
// import this module (scripts/checks/claim-gate.test.ts enforces it).
//
// Only the claim flow (`claim-flow.ts`) may call `confirmClaimText`, and only from the user's Confirm.
// Any later stage that sends a claim anywhere calls `assertConfirmedClaim` first, at its entry.

import { checkClaimText, type ClaimSource, type ClaimTextProblem } from '../../shared/claim'

// Compile-time only: no value exists at run time. Because the brand is a required property keyed by a
// symbol no other module can name, an object literal never type-checks as a `ConfirmedClaim`.
declare const confirmedClaimBrand: unique symbol

/**
 * A claim the user confirmed. `text` is trimmed and 1 to `CLAIM_MAX_LENGTH` characters long;
 * `source` says where the claim came from.
 */
export interface ConfirmedClaim {
  readonly text: string
  readonly source: ClaimSource
  readonly [confirmedClaimBrand]: true
}

export const UNCONFIRMED_CLAIM_MESSAGE = 'Refused: the claim was not confirmed by the user'

// Every claim `confirmClaimText` ever minted. A look-alike, a spread copy, or a copy that crossed IPC
// is a different object, so it is never in the set. Weak, so a spent claim can be collected.
const minted = new WeakSet<object>()

/**
 * Mints the claim for `text` when it passes the one text rule (`checkClaimText`); otherwise mints
 * nothing and says why. Only the claim flow calls this.
 */
export function confirmClaimText(
  text: string,
  source: ClaimSource
): { ok: true; claim: ConfirmedClaim } | { ok: false; reason: ClaimTextProblem } {
  const checked = checkClaimText(text)
  if (!checked.ok) return { ok: false, reason: checked.reason }
  const claim = Object.freeze({ text: checked.text, source }) as unknown as ConfirmedClaim
  minted.add(claim)
  return { ok: true, claim }
}

/** True only for an object `confirmClaimText` minted in this process. */
export function isConfirmedClaim(value: unknown): value is ConfirmedClaim {
  return typeof value === 'object' && value !== null && minted.has(value)
}

/** Throws `UNCONFIRMED_CLAIM_MESSAGE` unless `value` is a minted claim. */
export function assertConfirmedClaim(value: unknown): asserts value is ConfirmedClaim {
  if (!isConfirmedClaim(value)) throw new Error(UNCONFIRMED_CLAIM_MESSAGE)
}
