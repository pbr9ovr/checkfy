import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import { CLAIM_MAX_LENGTH } from '../../shared/claim'
import { createFakeOcrEngine } from './fake-ocr-engine'
import { OCR_TIMEOUT_MS, normalizeOcrText, readClaimText, type OcrEngine } from './ocr-engine'

const image: CroppedCapture = { png: new Uint8Array([1, 2, 3]), width: 40, height: 20 }

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('normalizeOcrText', () => {
  it('joins lines with spaces', () => {
    expect(normalizeOcrText('Water boils at 100\r\ndegrees Celsius.\n')).toBe(
      'Water boils at 100 degrees Celsius.'
    )
    expect(normalizeOcrText('one\rtwo\t three')).toBe('one two three')
  })

  it('joins soft hyphenation and keeps hard hyphens', () => {
    expect(normalizeOcrText('evi-\ndence')).toBe('evidence')
    expect(normalizeOcrText('COVID-\n19')).toBe('COVID-19')
    expect(normalizeOcrText('well-\nKnown')).toBe('well-Known')
  })

  it('joins a word split at every hyphen of consecutive lines', () => {
    expect(normalizeOcrText('co-\no-\nperate')).toBe('cooperate')
  })

  it('removes control and zero-width characters', () => {
    expect(normalizeOcrText('a\u200Bb\u0007c')).toBe('abc')
    expect(normalizeOcrText('\uFEFFx\u0000y\u007Fz\u200D')).toBe('xyz')
    expect(normalizeOcrText('a\u000Bb\u000Cc\u000Ed\u001Fe\u200Cf')).toBe('abcdef')
  })

  it('turns whitespace into an empty string', () => {
    expect(normalizeOcrText(' \n\t \r\n ')).toBe('')
    expect(normalizeOcrText('')).toBe('')
  })
})

describe('readClaimText', () => {
  it('returns found text from the fake engine, normalised', async () => {
    const engine = createFakeOcrEngine({ text: '  Water boils\nat 100 degrees.\n' })
    const reading = await readClaimText(engine, image)
    expect(reading).toEqual({ text: 'Water boils at 100 degrees.', ocr: 'found', truncated: false })
    expect(engine.calls).toEqual([image])
    expect(engine.disposeCount).toBe(0)
  })

  it('returns empty when the engine finds nothing', async () => {
    const reading = await readClaimText(createFakeOcrEngine({ text: ' \n ' }), image)
    expect(reading).toEqual({ text: '', ocr: 'empty', truncated: false })
  })

  it('turns a rejection into failed and warns', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = new Error('worker crashed')
    const engine = createFakeOcrEngine({ error })

    const reading = await readClaimText(engine, image)

    expect(reading).toEqual({ text: '', ocr: 'failed', truncated: false })
    expect(warn).toHaveBeenCalledWith('CHECKFY: text extraction failed', error)
    expect(engine.disposeCount).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('turns a synchronous throw into failed and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = new Error('no worker')
    const engine: OcrEngine = {
      recognize: () => {
        throw error
      },
      dispose: () => undefined
    }

    const reading = await readClaimText(engine, image)

    expect(reading).toEqual({ text: '', ocr: 'failed', truncated: false })
    expect(warn).toHaveBeenCalledWith('CHECKFY: text extraction failed', error)
  })

  it('times out to failed and disposes the engine', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const engine = createFakeOcrEngine({ pending: true })

    const pending = readClaimText(engine, image, { timeoutMs: 5000 })
    await vi.advanceTimersByTimeAsync(4999)
    expect(engine.disposeCount).toBe(0)
    await vi.advanceTimersByTimeAsync(1)

    expect(await pending).toEqual({ text: '', ocr: 'failed', truncated: false })
    expect(engine.disposeCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits OCR_TIMEOUT_MS by default', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const engine = createFakeOcrEngine({ pending: true })

    const pending = readClaimText(engine, image)
    await vi.advanceTimersByTimeAsync(OCR_TIMEOUT_MS - 1)
    expect(engine.disposeCount).toBe(0)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).ocr).toBe('failed')
    expect(engine.disposeCount).toBe(1)
  })

  it('a timeout from a replaced read does not dispose the engine; the newest read still does', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const engine = createFakeOcrEngine({ pending: true })

    const older = readClaimText(engine, image, { timeoutMs: 100 })
    await vi.advanceTimersByTimeAsync(50)
    const newer = readClaimText(engine, image, { timeoutMs: 100 })

    // The older read times out at 100 ms, after the newer one has started on the same engine.
    await vi.advanceTimersByTimeAsync(50)
    expect((await older).ocr).toBe('failed')
    expect(engine.disposeCount).toBe(0)

    // The newer read's own timeout, at 150 ms, stops a worker that is stuck.
    await vi.advanceTimersByTimeAsync(50)
    expect((await newer).ocr).toBe('failed')
    expect(engine.disposeCount).toBe(1)
  })

  it('a timeout disposes its own engine, whatever other engines are reading', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stuck = createFakeOcrEngine({ pending: true })
    const other = createFakeOcrEngine({ pending: true })

    const pending = readClaimText(stuck, image, { timeoutMs: 100 })
    void readClaimText(other, image, { timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(100)

    expect((await pending).ocr).toBe('failed')
    expect(stuck.disposeCount).toBe(1)
    expect(other.disposeCount).toBe(0)
  })

  it('still returns failed when dispose throws on a timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const engine: OcrEngine = {
      recognize: () => new Promise<string>(() => undefined),
      dispose: () => {
        throw new Error('already gone')
      }
    }

    const pending = readClaimText(engine, image, { timeoutMs: 10 })
    await vi.advanceTimersByTimeAsync(10)

    expect(await pending).toEqual({ text: '', ocr: 'failed', truncated: false })
  })

  it('does not leave an unhandled rejection when the engine fails after the timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let rejectLate: (error: Error) => void = () => undefined
    const engine: OcrEngine = {
      recognize: () =>
        new Promise<string>((_resolve, reject) => {
          rejectLate = reject
        }),
      dispose: () => undefined
    }

    const pending = readClaimText(engine, image, { timeoutMs: 10 })
    await vi.advanceTimersByTimeAsync(10)
    expect((await pending).ocr).toBe('failed')

    rejectLate(new Error('worker terminated'))
    await vi.advanceTimersByTimeAsync(0)
  })

  it('cuts long text to CLAIM_MAX_LENGTH and marks it truncated', async () => {
    const engine = createFakeOcrEngine({ text: 'a'.repeat(CLAIM_MAX_LENGTH + 50) })
    const reading = await readClaimText(engine, image)
    expect(reading.ocr).toBe('found')
    expect(reading.truncated).toBe(true)
    expect(reading.text).toBe('a'.repeat(CLAIM_MAX_LENGTH))
  })

  it('trims the end after the cut', async () => {
    const text = `${'a'.repeat(CLAIM_MAX_LENGTH - 1)} ${'b'.repeat(20)}`
    const reading = await readClaimText(createFakeOcrEngine({ text }), image)
    expect(reading.truncated).toBe(true)
    expect(reading.text).toBe('a'.repeat(CLAIM_MAX_LENGTH - 1))
  })

  it('does not mark text of exactly CLAIM_MAX_LENGTH as truncated', async () => {
    const engine = createFakeOcrEngine({ text: 'a'.repeat(CLAIM_MAX_LENGTH) })
    const reading = await readClaimText(engine, image)
    expect(reading.truncated).toBe(false)
    expect(reading.text).toHaveLength(CLAIM_MAX_LENGTH)
  })

  it('never ends on a lone high surrogate', async () => {
    const text = `${'a'.repeat(CLAIM_MAX_LENGTH - 1)}\u{1F600}`
    expect(text).toHaveLength(CLAIM_MAX_LENGTH + 1)

    const reading = await readClaimText(createFakeOcrEngine({ text }), image)

    expect(reading.truncated).toBe(true)
    expect(reading.text).toBe('a'.repeat(CLAIM_MAX_LENGTH - 1))
    const last = reading.text.charCodeAt(reading.text.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })

  it('clears its timer on success', async () => {
    vi.useFakeTimers()
    const engine = createFakeOcrEngine({ text: 'Water boils at 100 degrees.' })
    await readClaimText(engine, image)
    expect(vi.getTimerCount()).toBe(0)
  })
})
