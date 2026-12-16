import { describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../shared/capture'
import {
  createSmokeRecorder,
  installSmokeHooks,
  SMOKE_HOOKS_KEY,
  smokeHooksEnabled
} from './smoke-hooks'

describe('smokeHooksEnabled', () => {
  it('disabled when packaged', () => {
    expect(smokeHooksEnabled({ CHECKFY_SMOKE_HOOKS: '1' }, true)).toBe(false)
  })

  it('disabled without CHECKFY_SMOKE_HOOKS=1', () => {
    expect(smokeHooksEnabled({}, false)).toBe(false)
    expect(smokeHooksEnabled({ CHECKFY_SMOKE_HOOKS: '0' }, false)).toBe(false)
    expect(smokeHooksEnabled({ CHECKFY_SMOKE_HOOKS: 'true' }, false)).toBe(false)
  })

  it('enabled for an unpackaged build with CHECKFY_SMOKE_HOOKS=1', () => {
    expect(smokeHooksEnabled({ CHECKFY_SMOKE_HOOKS: '1' }, false)).toBe(true)
  })
})

describe('createSmokeRecorder', () => {
  const capture = (width: number, height: number): CroppedCapture =>
    ({ width, height, png: new Uint8Array([1, 2, 3]) }) as unknown as CroppedCapture

  it('recorder records sizes only and calls the wrapped handler', async () => {
    const recorder = createSmokeRecorder()
    const handler = vi.fn(() => Promise.resolve())
    const wrapped = recorder.wrap(handler)
    const first = capture(120, 80)

    const result = wrapped(first)

    expect(handler).toHaveBeenCalledWith(first)
    await expect(result).resolves.toBeUndefined()
    wrapped(capture(30, 40))
    expect(recorder.captures()).toEqual([
      { width: 120, height: 80 },
      { width: 30, height: 40 }
    ])
    expect(Object.keys(recorder.captures()[0]!).sort()).toEqual(['height', 'width'])
  })

  it('returns the wrapped handler result and hands out a copy of the records', () => {
    const recorder = createSmokeRecorder()
    const wrapped = recorder.wrap(() => undefined)
    wrapped(capture(5, 6))

    const copy = recorder.captures()
    copy.push({ width: 1, height: 1 })
    copy[0]!.width = 999

    expect(recorder.captures()).toEqual([{ width: 5, height: 6 }])
  })
})

describe('installSmokeHooks', () => {
  it('installSmokeHooks puts a frozen object at __checkfySmoke', () => {
    const target: Record<string, unknown> = {}
    const hooks = { startCapture: vi.fn(() => Promise.resolve()), captures: () => [] }

    installSmokeHooks(target, hooks)

    expect(SMOKE_HOOKS_KEY).toBe('__checkfySmoke')
    const installed = target[SMOKE_HOOKS_KEY] as typeof hooks
    expect(installed).not.toBe(hooks)
    expect(Object.isFrozen(installed)).toBe(true)
    expect(installed.captures).toBe(hooks.captures)
    expect(Object.isFrozen(hooks)).toBe(false)
  })
})
