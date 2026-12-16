import { normalizeAddress } from './address-policy'
import { requestErrorReason, UrlFetchError } from './fetch-error'

// The name lookup a connection runs for itself. The address check happens in here,
// so a socket can only ever be given an address that passed the policy. Pure: it
// imports no Node module, the resolver is handed in.

export type Resolver = (hostname: string) => Promise<ReadonlyArray<{ address: string; family: number }>>

type Answer = { address: string; family: number }

/** The shape Node's socket code calls: the single form `(null, address, family)` or, with `all`, `(null, list)`. */
export type LookupLike = (
  hostname: string,
  options: { family?: number | string; all?: boolean; hints?: number },
  callback: (error: Error | null, address: string | Answer[], family?: number) => void
) => void

export interface PinnedLookup {
  lookup: LookupLike
  /** The normalized addresses this lookup has handed to a socket so far. */
  validated(): ReadonlySet<string>
}

/** 4 or 6 when the options ask for one family (as a number or as `IPv4` / `IPv6`), else 0. */
function requestedFamily(family: number | string | undefined): 0 | 4 | 6 {
  if (family === 4 || family === 'IPv4') return 4
  if (family === 6 || family === 'IPv6') return 6
  return 0
}

/**
 * Builds a lookup that resolves each call afresh, refuses the whole answer when
 * any address in it is not allowed, and records what it handed to the socket.
 */
export function createPinnedLookup(deps: {
  resolve: Resolver
  isAllowedAddress(ip: string): boolean
}): PinnedLookup {
  const validated = new Set<string>()

  async function checkedAnswers(hostname: string, family: 0 | 4 | 6): Promise<Answer[]> {
    let answers: ReadonlyArray<Answer>
    try {
      answers = await deps.resolve(hostname)
    } catch (error) {
      throw new UrlFetchError(requestErrorReason(error))
    }
    if (!answers.every((answer) => deps.isAllowedAddress(answer.address))) {
      throw new UrlFetchError('blocked-address')
    }
    const usable = answers.filter((answer) => family === 0 || answer.family === family)
    if (usable.length === 0) throw new UrlFetchError('not-found')
    for (const answer of usable) validated.add(normalizeAddress(answer.address))
    return usable.map(({ address, family: answerFamily }) => ({ address, family: answerFamily }))
  }

  const lookup: LookupLike = (hostname, options, callback) => {
    const all = options.all === true
    checkedAnswers(hostname, requestedFamily(options.family)).then(
      (usable) => {
        const first = usable[0]!
        if (all) callback(null, usable)
        else callback(null, first.address, first.family)
      },
      (error: Error) => {
        if (all) callback(error, [])
        else callback(error, '')
      }
    )
  }

  return { lookup, validated: () => validated }
}

/**
 * The second guard, after the response: the socket's own remote address must be
 * one the lookup handed out, and the policy must still allow it.
 */
export function remoteAddressAllowed(
  remote: string | undefined,
  expected: ReadonlySet<string>,
  isAllowedAddress: (ip: string) => boolean
): boolean {
  if (remote === undefined) return false
  const normalized = normalizeAddress(remote)
  return expected.has(normalized) && isAllowedAddress(normalized)
}
