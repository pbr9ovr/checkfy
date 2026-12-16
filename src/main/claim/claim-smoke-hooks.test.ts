import { describe, expect, it, vi } from 'vitest'
import type { ClaimTextReading } from '../ocr/ocr-engine'
import type { ClaimConfirmedHandler } from './claim-flow'
import {
  CLAIM_SMOKE_HOOKS_KEY,
  createClaimSmokeRecorder,
  installClaimSmokeHooks
} from './claim-smoke-hooks'
import { confirmClaimText } from './confirmed-claim'

function mintClaim(text: string) {
  const minted = confirmClaimText(text, 'screenshot')
  if (!minted.ok) throw new Error('test claim was refused')
  return minted.claim
}

describe('createClaimSmokeRecorder', () => {
  it('recorder records lengths only and calls the wrapped handler', async () => {
    const recorder = createClaimSmokeRecorder()
    const handler = vi.fn<ClaimConfirmedHandler>(() => Promise.resolve())
    const wrapped = recorder.wrap(handler)
    const claim = mintClaim('  hello  ')

    const result = wrapped(claim, { image: null })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(claim, { image: null })
    await expect(result).resolves.toBeUndefined()
    expect(recorder.confirmed()).toEqual([{ length: 5 }])
    expect(JSON.stringify(recorder.confirmed())).not.toContain('hello')
    expect(Object.keys(recorder.confirmed()[0]!)).toEqual(['length'])
  })

  it('wrap records the length and forwards the claim and the context', () => {
    const recorder = createClaimSmokeRecorder()
    const handler = vi.fn<ClaimConfirmedHandler>()
    const claim = mintClaim('abc')
    const context = { image: { png: Uint8Array.of(1, 2, 3), width: 4, height: 5 } }

    recorder.wrap(handler)(claim, context)

    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0]![0]).toBe(claim)
    expect(handler.mock.calls[0]![1]).toBe(context)
    expect(recorder.confirmed()).toEqual([{ length: 3 }])
    expect(JSON.stringify(recorder.confirmed())).not.toContain('png')
  })

  it('hands out a copy of the records', () => {
    const recorder = createClaimSmokeRecorder()
    recorder.wrap(() => undefined)(mintClaim('abc'), { image: null })

    const copy = recorder.confirmed()
    copy.push({ length: 99 })
    copy[0]!.length = 42

    expect(recorder.confirmed()).toEqual([{ length: 3 }])
  })
})

describe('installClaimSmokeHooks', () => {
  it('installClaimSmokeHooks puts a frozen object at __checkfyClaimSmoke', async () => {
    const target: Record<string, unknown> = {}
    const reading: ClaimTextReading = { text: 'x', ocr: 'found', truncated: false }
    const recognize = vi.fn((_png: Uint8Array, _width: number, _height: number) =>
      Promise.resolve(reading)
    )
    const confirmed = vi.fn(() => [{ length: 1 }])

    installClaimSmokeHooks(target, { recognize, confirmed })

    expect(CLAIM_SMOKE_HOOKS_KEY).toBe('__checkfyClaimSmoke')
    const installed = target['__checkfyClaimSmoke'] as {
      recognize: typeof recognize
      confirmed: typeof confirmed
    }
    expect(Object.isFrozen(installed)).toBe(true)
    expect(typeof installed.recognize).toBe('function')
    expect(typeof installed.confirmed).toBe('function')
    await expect(installed.recognize(new Uint8Array([1]), 2, 3)).resolves.toBe(reading)
    expect(recognize).toHaveBeenCalledWith(new Uint8Array([1]), 2, 3)
    expect(installed.confirmed()).toEqual([{ length: 1 }])
  })
})
