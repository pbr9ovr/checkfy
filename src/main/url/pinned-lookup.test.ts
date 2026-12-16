import { describe, expect, it, vi } from 'vitest'
import { isPublicAddress } from './address-policy'
import { UrlFetchError } from './fetch-error'
import { createPinnedLookup, remoteAddressAllowed, type LookupLike, type Resolver } from './pinned-lookup'

type Answer = { address: string; family: number }
type Outcome = { error: Error | null; address: string | Answer[]; family: number | undefined }

/** Runs one lookup and waits for the callback Node would be given. */
function run(lookup: LookupLike, options: Parameters<LookupLike>[1]): Promise<Outcome> {
  return new Promise((resolve) => {
    lookup('news.example', options, (error, address, family) => resolve({ error, address, family }))
  })
}

const resolverOf = (...answers: Answer[]): Resolver => vi.fn(async () => answers)

const PUBLIC_4: Answer = { address: '93.184.216.34', family: 4 }
const PUBLIC_6: Answer = { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }

describe('createPinnedLookup', () => {
  it('with all:true it answers the whole checked list', async () => {
    const { lookup } = createPinnedLookup({ resolve: resolverOf(PUBLIC_4, PUBLIC_6), isAllowedAddress: isPublicAddress })
    const outcome = await run(lookup, { all: true, hints: 0 })
    expect(outcome.error).toBeNull()
    expect(outcome.address).toEqual([PUBLIC_4, PUBLIC_6])
  })

  it('without all it answers the first address and its family', async () => {
    const { lookup } = createPinnedLookup({ resolve: resolverOf(PUBLIC_6, PUBLIC_4), isAllowedAddress: isPublicAddress })
    const outcome = await run(lookup, {})
    expect(outcome.error).toBeNull()
    expect(outcome.address).toBe(PUBLIC_6.address)
    expect(outcome.family).toBe(6)
  })

  it('family 4 or 6 filters the answer; nothing left is not-found', async () => {
    const pinned = createPinnedLookup({ resolve: resolverOf(PUBLIC_6, PUBLIC_4), isAllowedAddress: isPublicAddress })
    expect((await run(pinned.lookup, { family: 4, all: true })).address).toEqual([PUBLIC_4])
    expect((await run(pinned.lookup, { family: 6 })).address).toBe(PUBLIC_6.address)
    expect((await run(pinned.lookup, { family: 'IPv4' })).address).toBe(PUBLIC_4.address)
    expect((await run(pinned.lookup, { family: 'IPv6', all: true })).address).toEqual([PUBLIC_6])
    expect((await run(pinned.lookup, { family: 0, all: true })).address).toEqual([PUBLIC_6, PUBLIC_4])

    const onlyV4 = createPinnedLookup({ resolve: resolverOf(PUBLIC_4), isAllowedAddress: isPublicAddress })
    const outcome = await run(onlyV4.lookup, { family: 6 })
    expect(outcome.error).toBeInstanceOf(UrlFetchError)
    expect((outcome.error as UrlFetchError).reason).toBe('not-found')
    expect(onlyV4.validated().size).toBe(0)
  })

  it('an answer with one private address among public ones is refused whole as blocked-address', async () => {
    const pinned = createPinnedLookup({
      resolve: resolverOf(PUBLIC_4, { address: '10.0.0.5', family: 4 }),
      isAllowedAddress: isPublicAddress
    })
    for (const options of [{ all: true }, {}, { family: 4 }]) {
      const outcome = await run(pinned.lookup, options)
      expect(outcome.error, JSON.stringify(options)).toBeInstanceOf(UrlFetchError)
      expect((outcome.error as UrlFetchError).reason).toBe('blocked-address')
    }
    expect(pinned.validated().size).toBe(0)
  })

  it('an IPv4-mapped private answer is refused', async () => {
    for (const address of ['::ffff:10.0.0.5', '::ffff:7f00:1', '::ffff:192.168.1.1']) {
      const pinned = createPinnedLookup({
        resolve: resolverOf({ address, family: 6 }),
        isAllowedAddress: isPublicAddress
      })
      const outcome = await run(pinned.lookup, { all: true })
      expect((outcome.error as UrlFetchError | null)?.reason, address).toBe('blocked-address')
    }
  })

  it('an empty answer is not-found; a resolver ENOTFOUND is not-found; EAI_AGAIN is network', async () => {
    const reasonOf = async (resolve: Resolver): Promise<unknown> => {
      const outcome = await run(createPinnedLookup({ resolve, isAllowedAddress: isPublicAddress }).lookup, { all: true })
      expect(outcome.error).toBeInstanceOf(UrlFetchError)
      expect(outcome.address).toEqual([])
      return (outcome.error as UrlFetchError).reason
    }
    expect(await reasonOf(async () => [])).toBe('not-found')
    expect(await reasonOf(async () => Promise.reject(Object.assign(new Error('no such host'), { code: 'ENOTFOUND' })))).toBe('not-found')
    expect(await reasonOf(async () => Promise.reject(Object.assign(new Error('try again'), { code: 'EAI_AGAIN' })))).toBe('network')
    expect(
      await reasonOf(() => {
        throw new Error('resolver threw at once')
      })
    ).toBe('network')
  })

  it('every call resolves again and records what it allowed', async () => {
    const resolve = vi
      .fn<Resolver>()
      .mockResolvedValueOnce([PUBLIC_4])
      .mockResolvedValueOnce([{ address: '::FFFF:93.184.216.35', family: 6 }, PUBLIC_6])
    const pinned = createPinnedLookup({ resolve, isAllowedAddress: isPublicAddress })
    expect(pinned.validated().size).toBe(0)

    await run(pinned.lookup, { all: true })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect([...pinned.validated()]).toEqual(['93.184.216.34'])

    await run(pinned.lookup, { all: true })
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(resolve).toHaveBeenLastCalledWith('news.example')
    expect([...pinned.validated()].sort()).toEqual(['2606:2800:220:1:248:1893:25c8:1946', '93.184.216.34', '93.184.216.35'])
  })
})

describe('remoteAddressAllowed', () => {
  const allowAll = (): boolean => true
  const expected: ReadonlySet<string> = new Set(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])

  it('is true for a recorded allowed address, also in ::ffff: form', () => {
    expect(remoteAddressAllowed('93.184.216.34', expected, isPublicAddress)).toBe(true)
    expect(remoteAddressAllowed('::ffff:93.184.216.34', expected, isPublicAddress)).toBe(true)
    expect(remoteAddressAllowed('::ffff:5db8:d822', expected, isPublicAddress)).toBe(true)
    expect(remoteAddressAllowed('2606:2800:220:1:248:1893:25C8:1946', expected, isPublicAddress)).toBe(true)
  })

  it('is false for undefined, an unrecorded address, or a recorded address the policy refuses', () => {
    expect(remoteAddressAllowed(undefined, expected, allowAll)).toBe(false)
    expect(remoteAddressAllowed('93.184.216.99', expected, allowAll)).toBe(false)
    expect(remoteAddressAllowed('127.0.0.1', new Set(['127.0.0.1']), isPublicAddress)).toBe(false)
    expect(remoteAddressAllowed('::ffff:127.0.0.1', new Set(['127.0.0.1']), isPublicAddress)).toBe(false)
    expect(remoteAddressAllowed('93.184.216.34', new Set(), allowAll)).toBe(false)
  })
})
