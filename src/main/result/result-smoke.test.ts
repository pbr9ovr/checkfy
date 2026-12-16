import { describe, expect, it, vi } from 'vitest'
import {
  createSmokeLinkRecorder,
  createSmokeToastFactory,
  installResultSmokeHooks,
  RESULT_SMOKE_HOOKS_KEY
} from './result-smoke'

describe('createSmokeToastFactory', () => {
  it('the smoke toast records title and body, marks closed, and clickLatest fires the newest open toast or returns false', () => {
    const factory = createSmokeToastFactory()
    expect(factory.clickLatest()).toBe(false)

    const older = factory.create({ title: 'first title', body: 'first body' })
    const newer = factory.create({ title: 'second title', body: 'second body' })
    const olderClicked = vi.fn()
    const newerClicked = vi.fn()
    older.on('click', olderClicked)
    newer.on('click', newerClicked)

    // A toast is recorded when it is shown, not when it is created.
    expect(factory.records()).toEqual([])
    older.show()
    newer.show()
    expect(factory.records()).toEqual([
      { title: 'first title', body: 'first body', closed: false },
      { title: 'second title', body: 'second body', closed: false }
    ])

    // The newest open toast takes the click, and a click does not close it.
    expect(factory.clickLatest()).toBe(true)
    expect(newerClicked).toHaveBeenCalledTimes(1)
    expect(olderClicked).not.toHaveBeenCalled()
    expect(factory.records()[1]?.closed).toBe(false)

    // A closed toast is skipped: the click falls back to the older one that is still open.
    newer.close()
    expect(factory.records().map((record) => record.closed)).toEqual([false, true])
    expect(factory.clickLatest()).toBe(true)
    expect(olderClicked).toHaveBeenCalledTimes(1)
    expect(newerClicked).toHaveBeenCalledTimes(1)

    older.close()
    expect(factory.clickLatest()).toBe(false)
    expect(olderClicked).toHaveBeenCalledTimes(1)
  })

  it('hands out a copy of the records', () => {
    const factory = createSmokeToastFactory()
    factory.create({ title: 't', body: 'b' }).show()

    const copy = factory.records()
    copy.push({ title: 'x', body: 'y', closed: true })
    copy[0]!.closed = true

    expect(factory.records()).toEqual([{ title: 't', body: 'b', closed: false }])
  })

  it('works unbound, because the wiring passes create and the hooks as plain functions', () => {
    const { create, records, clickLatest } = createSmokeToastFactory()
    const toast = create({ title: 't', body: 'b' })
    toast.show()

    expect(records()).toHaveLength(1)
    expect(clickLatest()).toBe(true)
  })

  it('accepts the failed listener and never fires it', () => {
    const factory = createSmokeToastFactory()
    const toast = factory.create({ title: 't', body: 'b' })
    const failed = vi.fn()

    toast.on('failed', failed)
    toast.show()
    factory.clickLatest()

    expect(failed).not.toHaveBeenCalled()
  })
})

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
  it('installResultSmokeHooks puts a frozen object at __checkfyResultSmoke', () => {
    const target: Record<string, unknown> = {}
    const toasts = vi.fn(() => [{ title: 't', body: 'b', closed: false }])
    const clickToast = vi.fn(() => true)
    const openedLinks = vi.fn(() => ['https://example.org/'])

    installResultSmokeHooks(target, { toasts, clickToast, openedLinks })

    expect(RESULT_SMOKE_HOOKS_KEY).toBe('__checkfyResultSmoke')
    const installed = target['__checkfyResultSmoke'] as {
      toasts: typeof toasts
      clickToast: typeof clickToast
      openedLinks: typeof openedLinks
    }
    expect(Object.isFrozen(installed)).toBe(true)
    expect(installed.toasts()).toEqual([{ title: 't', body: 'b', closed: false }])
    expect(installed.clickToast()).toBe(true)
    expect(installed.openedLinks()).toEqual(['https://example.org/'])
  })
})
