import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import {
  TESSERACT_LANGUAGE,
  TESSERACT_MODEL_DIR,
  createTesseractOcrEngine,
  isLocalAbsolutePath,
  resolveTesseractPaths,
  type CreateTesseractWorker,
  type TesseractPackage,
  type TesseractPaths,
  type TesseractWorkerLike,
  type TesseractWorkerOptions
} from './tesseract-engine'

const PATHS: TesseractPaths = {
  langPath: 'C:\\app\\node_modules\\@tesseract.js-data\\eng\\4.0.0_best_int',
  workerPath: 'C:\\app\\node_modules\\tesseract.js\\src\\worker-script\\node\\index.js'
}

const IMAGE: CroppedCapture = { png: Uint8Array.of(1, 2, 3), width: 3, height: 1 }

interface FakeWorker extends TesseractWorkerLike {
  readonly recognized: Buffer[]
  terminated: number
}

function fakeWorker(text = 'a claim'): FakeWorker {
  const worker: FakeWorker = {
    recognized: [],
    terminated: 0,
    recognize: vi.fn(async (image: Buffer) => {
      worker.recognized.push(image)
      return { data: { text } }
    }),
    terminate: vi.fn(async () => {
      worker.terminated += 1
    })
  }
  return worker
}

function setup(overrides: { fileExists?: (path: string) => boolean } = {}) {
  const workers: FakeWorker[] = []
  const createWorker = vi.fn<CreateTesseractWorker>(async () => {
    const worker = fakeWorker()
    workers.push(worker)
    return worker
  })
  const fileExists = vi.fn(overrides.fileExists ?? (() => true))
  return { workers, createWorker, fileExists }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('resolveTesseractPaths', () => {
  const packageDir = (name: TesseractPackage): string =>
    name === 'tesseract.js'
      ? 'C:\\x\\resources\\app.asar\\node_modules\\tesseract.js'
      : 'C:\\x\\resources\\app.asar\\node_modules\\@tesseract.js-data\\eng'

  it('points at the best_int English model and the node worker script', () => {
    const paths = resolveTesseractPaths({
      isPackaged: false,
      packageDir: (name) => (name === 'tesseract.js' ? 'C:\\p\\tesseract.js' : 'C:\\p\\eng')
    })
    expect(TESSERACT_LANGUAGE).toBe('eng')
    expect(TESSERACT_MODEL_DIR).toBe('4.0.0_best_int')
    expect(paths).toEqual({
      langPath: 'C:\\p\\eng\\4.0.0_best_int',
      workerPath: 'C:\\p\\tesseract.js\\src\\worker-script\\node\\index.js'
    })
  })

  it('packaged paths use app.asar.unpacked', () => {
    const packaged = resolveTesseractPaths({ isPackaged: true, packageDir })
    expect(packaged.langPath).toBe(
      'C:\\x\\resources\\app.asar.unpacked\\node_modules\\@tesseract.js-data\\eng\\4.0.0_best_int'
    )
    expect(packaged.workerPath).toBe(
      'C:\\x\\resources\\app.asar.unpacked\\node_modules\\tesseract.js\\src\\worker-script\\node\\index.js'
    )

    const loose = resolveTesseractPaths({ isPackaged: true, packageDir: () => 'C:\\p\\pkg' })
    expect(loose.langPath).toBe('C:\\p\\pkg\\4.0.0_best_int')

    const unpackaged = resolveTesseractPaths({ isPackaged: false, packageDir })
    expect(unpackaged.langPath).toBe(
      'C:\\x\\resources\\app.asar\\node_modules\\@tesseract.js-data\\eng\\4.0.0_best_int'
    )
  })
})

describe('isLocalAbsolutePath', () => {
  it('accepts a drive path and refuses URLs and relative paths', () => {
    expect(isLocalAbsolutePath('C:\\models\\eng')).toBe(true)
    expect(isLocalAbsolutePath('https://example.invalid/eng')).toBe(false)
    expect(isLocalAbsolutePath('file:///C:/models/eng')).toBe(false)
    expect(isLocalAbsolutePath('models\\eng')).toBe(false)
  })
})

describe('createTesseractOcrEngine', () => {
  it('refuses URL, file:// and relative paths at creation', () => {
    const { createWorker } = setup()
    const refused = 'Tesseract paths must be absolute local paths'
    for (const bad of ['https://example.invalid/eng', 'file:///C:/models/eng', 'models\\eng']) {
      expect(() =>
        createTesseractOcrEngine({ paths: { ...PATHS, langPath: bad }, createWorker })
      ).toThrow(refused)
      expect(() =>
        createTesseractOcrEngine({ paths: { ...PATHS, workerPath: bad }, createWorker })
      ).toThrow(refused)
    }
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('creates one worker lazily, local only', async () => {
    const { createWorker, fileExists, workers } = setup()
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists })
    expect(createWorker).not.toHaveBeenCalled()

    await engine.recognize(IMAGE)
    await engine.recognize(IMAGE)

    expect(createWorker).toHaveBeenCalledTimes(1)
    expect(createWorker).toHaveBeenCalledWith('eng', 1, {
      langPath: PATHS.langPath,
      workerPath: PATHS.workerPath,
      cacheMethod: 'none',
      gzip: true,
      logger: expect.any(Function),
      errorHandler: expect.any(Function)
    })
    expect(fileExists).toHaveBeenCalledWith(`${PATHS.langPath}\\eng.traineddata.gz`)
    expect(workers[0].recognized).toHaveLength(2)
  })

  it('recognize passes the preprocessed PNG as a Buffer and returns data.text', async () => {
    const preprocessed = Uint8Array.of(9, 8, 7, 6)
    const preprocess = vi.fn(() => preprocessed)
    const withPreprocessor = setup()
    const engine = createTesseractOcrEngine({
      paths: PATHS,
      preprocess,
      createWorker: withPreprocessor.createWorker,
      fileExists: withPreprocessor.fileExists
    })

    await expect(engine.recognize(IMAGE)).resolves.toBe('a claim')
    expect(preprocess).toHaveBeenCalledWith(IMAGE)
    const [sent] = withPreprocessor.workers[0].recognized
    expect(Buffer.isBuffer(sent)).toBe(true)
    expect([...sent]).toEqual([9, 8, 7, 6])

    const plain = setup()
    const plainEngine = createTesseractOcrEngine({
      paths: PATHS,
      createWorker: plain.createWorker,
      fileExists: plain.fileExists
    })
    await plainEngine.recognize(IMAGE)
    const [raw] = plain.workers[0].recognized
    expect(Buffer.isBuffer(raw)).toBe(true)
    expect([...raw]).toEqual([1, 2, 3])
  })

  it('missing language data rejects without spawning a worker', async () => {
    const { createWorker } = setup()
    const engine = createTesseractOcrEngine({
      paths: PATHS,
      createWorker,
      fileExists: () => false
    })
    await expect(engine.recognize(IMAGE)).rejects.toThrow('OCR language data not found')
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('a missing worker script rejects without spawning a worker', async () => {
    const { createWorker, fileExists } = setup({ fileExists: (path) => path !== PATHS.workerPath })
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists })
    await expect(engine.recognize(IMAGE)).rejects.toThrow('OCR worker script not found')
    expect(fileExists).toHaveBeenCalledWith(PATHS.workerPath)
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('a failed worker start is retried on the next call', async () => {
    const { workers, fileExists } = setup()
    const createWorker = vi
      .fn<CreateTesseractWorker>()
      .mockRejectedValueOnce(new Error('start failed'))
      .mockImplementation(async () => {
        const worker = fakeWorker('second try')
        workers.push(worker)
        return worker
      })
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists })

    await expect(engine.recognize(IMAGE)).rejects.toThrow('start failed')
    await expect(engine.recognize(IMAGE)).resolves.toBe('second try')
    expect(createWorker).toHaveBeenCalledTimes(2)
  })

  it('dispose terminates the worker and the next recognize starts a new one', async () => {
    const { createWorker, fileExists, workers } = setup()
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists })

    await engine.recognize(IMAGE)
    engine.dispose()
    await vi.waitFor(() => expect(workers[0].terminated).toBe(1))

    await engine.recognize(IMAGE)
    expect(createWorker).toHaveBeenCalledTimes(2)
    expect(workers[1].terminated).toBe(0)
  })

  it('dispose is safe before any start, twice, and when the worker or its start fails', async () => {
    const idle = setup()
    const idleEngine = createTesseractOcrEngine({
      paths: PATHS,
      createWorker: idle.createWorker,
      fileExists: idle.fileExists
    })
    expect(() => {
      idleEngine.dispose()
      idleEngine.dispose()
    }).not.toThrow()

    const stubborn = fakeWorker()
    stubborn.terminate = vi.fn(() => Promise.reject(new Error('already gone')))
    const stubbornEngine = createTesseractOcrEngine({
      paths: PATHS,
      createWorker: async () => stubborn,
      fileExists: () => true
    })
    await stubbornEngine.recognize(IMAGE)
    stubbornEngine.dispose()
    stubbornEngine.dispose()
    await vi.waitFor(() => expect(stubborn.terminate).toHaveBeenCalledTimes(1))

    const failing = createTesseractOcrEngine({
      paths: PATHS,
      createWorker: () => Promise.reject(new Error('never started')),
      fileExists: () => true
    })
    const pending = failing.recognize(IMAGE)
    failing.dispose()
    await expect(pending).rejects.toThrow('never started')
  })

  it('dispose while starting terminates the worker when it arrives', async () => {
    const worker = fakeWorker()
    let arrive!: (worker: TesseractWorkerLike) => void
    const starting = new Promise<TesseractWorkerLike>((resolve) => {
      arrive = resolve
    })
    const createWorker = vi.fn<CreateTesseractWorker>(() => starting)
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists: () => true })

    const pending = engine.recognize(IMAGE)
    engine.dispose()
    expect(worker.terminated).toBe(0)

    arrive(worker)
    // The read must fail at once: a job sent to a worker that is being terminated never settles.
    await expect(pending).rejects.toThrow('OCR worker was stopped')
    await vi.waitFor(() => expect(worker.terminated).toBe(1))
    expect(worker.recognize).not.toHaveBeenCalled()
  })

  it('a read waiting on a stopped start does not run on the next worker either', async () => {
    const first = fakeWorker('first')
    const second = fakeWorker('second')
    const arrivals: Array<(worker: TesseractWorkerLike) => void> = []
    const createWorker = vi.fn<CreateTesseractWorker>(
      () => new Promise<TesseractWorkerLike>((resolve) => arrivals.push(resolve))
    )
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists: () => true })

    const stale = engine.recognize(IMAGE)
    engine.dispose()
    const current = engine.recognize(IMAGE)
    expect(createWorker).toHaveBeenCalledTimes(2)

    arrivals[1](second)
    arrivals[0](first)

    await expect(stale).rejects.toThrow('OCR worker was stopped')
    await expect(current).resolves.toBe('second')
    expect(first.recognize).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(first.terminated).toBe(1))
    expect(second.terminated).toBe(0)
  })

  it('an old start failing does not clear the memo of a newer start', async () => {
    const rejectors: Array<(error: Error) => void> = []
    const second = fakeWorker('second')
    const createWorker = vi.fn<CreateTesseractWorker>((): Promise<TesseractWorkerLike> => {
      if (rejectors.length === 0) {
        return new Promise<TesseractWorkerLike>((_resolve, reject) => rejectors.push(reject))
      }
      return Promise.resolve(second)
    })
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists: () => true })

    const stale = engine.recognize(IMAGE)
    engine.dispose()
    await expect(engine.recognize(IMAGE)).resolves.toBe('second')

    rejectors[0](new Error('old start failed'))
    await expect(stale).rejects.toThrow('old start failed')

    await expect(engine.recognize(IMAGE)).resolves.toBe('second')
    expect(createWorker).toHaveBeenCalledTimes(2)
  })

  it('errorHandler logs and does not throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { createWorker, fileExists } = setup()
    const engine = createTesseractOcrEngine({ paths: PATHS, createWorker, fileExists })
    await engine.recognize(IMAGE)

    const options = createWorker.mock.calls[0][2] as TesseractWorkerOptions
    const failure = new Error('job failed')
    expect(() => options.errorHandler(failure)).not.toThrow()
    expect(warn).toHaveBeenCalledWith('CHECKFY: OCR worker error', failure)
    expect(() => options.logger()).not.toThrow()
  })
})
