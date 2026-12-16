import { describe, expect, it, vi } from 'vitest'
import { createSmokeLinkRecorder, installResultSmokeHooks, RESULT_SMOKE_HOOKS_KEY } from './result-smoke'

describe('createSmokeLinkRecorder', () => {
  it('the link recorder records and resolves', async () => {
    const recorder = createSmokeLinkRecorder()
    expect(recorder.opened()).toEqual([])

    await expect(recorder.openExternal('https://example.org/a')).resolves.toBeUndefined()
    await recorder.openExternal('https://example.com/b')

    expect(recorder.opened()).toEqual(['https://example.org/a', 'https://example.com/b'])

    const copy = recorder.opened()
    copy.push('https://example.net/c')
    expect(recorder.opened()).toEqual(['https://example.org/a', 'https://example.com/b'])
  })

  it('works unbound', async () => {
    const { openExternal, opened } = createSmokeLinkRecorder()
    await openExternal('https://example.org/')
    expect(opened()).toEqual(['https://example.org/'])
  })
})

describe('installResultSmokeHooks', () => {
  it('installResultSmokeHooks puts a frozen object at __checkfyResultSmoke that holds only openedLinks', () => {
    const target: Record<string, unknown> = {}
    const openedLinks = vi.fn(() => ['https://example.org/'])

    installResultSmokeHooks(target, { openedLinks })

    expect(RESULT_SMOKE_HOOKS_KEY).toBe('__checkfyResultSmoke')
    const installed = target['__checkfyResultSmoke'] as { openedLinks: typeof openedLinks }
    expect(Object.isFrozen(installed)).toBe(true)
    expect(Object.keys(installed)).toEqual(['openedLinks'])
    expect(installed.openedLinks()).toEqual(['https://example.org/'])
  })
})
