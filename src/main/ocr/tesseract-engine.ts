// The default text reader: tesseract.js in a worker thread of the main process,
// reading the English model from node_modules. The language data path is always
// a local absolute path, so there is no download, no cache file and no network
// path. The pure parts (paths, guards, worker lifecycle) take their effects as
// arguments; the real worker runs only in the smoke test.

import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { OEM, createWorker as createTesseractJsWorker } from 'tesseract.js'
import type { CroppedCapture } from '../../shared/capture'
import type { OcrEngine } from './ocr-engine'

export const TESSERACT_LANGUAGE = 'eng'

/** The LSTM-only English model, 2.95 MB gzipped: the one tesseract's own default uses. */
export const TESSERACT_MODEL_DIR = '4.0.0_best_int'

const LANGUAGE_DATA_FILE = `${TESSERACT_LANGUAGE}.traineddata.gz`
const ASAR_SEGMENT = '\\app.asar\\'
const UNPACKED_SEGMENT = '\\app.asar.unpacked\\'
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

export interface TesseractPaths {
  /** The folder holding `eng.traineddata.gz`. */
  langPath: string
  /** The script a tesseract worker thread starts from. */
  workerPath: string
}

export type TesseractPackage = 'tesseract.js' | '@tesseract.js-data/eng'

/**
 * Where the model folder and the worker script are. A packaged app reads them
 * from `app.asar.unpacked`, because a worker thread cannot start from inside an
 * asar archive; a path with no `app.asar` segment is left as it is.
 */
export function resolveTesseractPaths(input: {
  isPackaged: boolean
  packageDir: (name: TesseractPackage) => string
}): TesseractPaths {
  const place = (path: string): string =>
    input.isPackaged ? path.replaceAll(ASAR_SEGMENT, UNPACKED_SEGMENT) : path
  return {
    langPath: place(win32.join(input.packageDir('@tesseract.js-data/eng'), TESSERACT_MODEL_DIR)),
    workerPath: place(
      win32.join(input.packageDir('tesseract.js'), 'src', 'worker-script', 'node', 'index.js')
    )
  }
}

/** True for a drive path such as `C:\models`; false for any URL and any relative path. */
export function isLocalAbsolutePath(p: string): boolean {
  return win32.isAbsolute(p) && !URL_SCHEME.test(p)
}

/** The slice of a tesseract.js worker this file uses. */
export interface TesseractWorkerLike {
  recognize(image: Buffer): Promise<{ data: { text: string } }>
  terminate(): Promise<unknown>
}

export interface TesseractWorkerOptions {
  langPath: string
  workerPath: string
  /** Never write a language file into the working folder. */
  cacheMethod: 'none'
  gzip: true
  logger: () => void
  /** Without one, a failed job throws inside tesseract's message handler. */
  errorHandler: (error: unknown) => void
}

export type CreateTesseractWorker = (
  language: string,
  oem: number,
  options: TesseractWorkerOptions
) => Promise<TesseractWorkerLike>

/**
 * Builds the engine. The worker starts on the first `recognize` and is reused
 * until `dispose`. Throws at creation when either path is a URL or relative:
 * that is a configuration bug, and it must show at startup.
 */
export function createTesseractOcrEngine(options: {
  paths: TesseractPaths
  preprocess?: (image: CroppedCapture) => Uint8Array
  createWorker?: CreateTesseractWorker
  fileExists?: (path: string) => boolean
}): OcrEngine {
  const { paths, preprocess } = options
  const createWorker = options.createWorker ?? createTesseractJsWorker
  const fileExists = options.fileExists ?? existsSync
  if (!isLocalAbsolutePath(paths.langPath) || !isLocalAbsolutePath(paths.workerPath)) {
    throw new Error('Tesseract paths must be absolute local paths')
  }

  let memo: Promise<TesseractWorkerLike> | undefined

  async function startWorker(): Promise<TesseractWorkerLike> {
    // Tesseract waits forever when the language file is missing, so look first.
    if (!fileExists(win32.join(paths.langPath, LANGUAGE_DATA_FILE))) {
      throw new Error('OCR language data not found')
    }
    // A missing worker script is an unhandled 'error' event in main, not a rejection.
    if (!fileExists(paths.workerPath)) {
      throw new Error('OCR worker script not found')
    }
    return createWorker(TESSERACT_LANGUAGE, OEM.LSTM_ONLY, {
      langPath: paths.langPath,
      workerPath: paths.workerPath,
      cacheMethod: 'none',
      gzip: true,
      logger: () => undefined,
      errorHandler: (err) => console.warn('CHECKFY: OCR worker error', err)
    })
  }

  function getWorker(): Promise<TesseractWorkerLike> {
    if (memo) return memo
    const starting = startWorker()
    memo = starting
    // A failed start must not stay memoised, or every later read would fail the same way.
    starting.catch(() => {
      if (memo === starting) memo = undefined
    })
    return starting
  }

  return {
    async recognize(image) {
      const starting = getWorker()
      const worker = await starting
      // `dispose` ran while the worker was starting: it is being terminated, and a job sent to it
      // would never settle.
      if (memo !== starting) throw new Error('OCR worker was stopped')
      const { data } = await worker.recognize(Buffer.from(preprocess ? preprocess(image) : image.png))
      return data.text
    },
    dispose() {
      const starting = memo
      memo = undefined
      if (!starting) return
      // Not awaited: a start that never finishes must not hold up quitting.
      starting.then((worker) => worker.terminate()).catch(() => undefined)
    }
  }
}
