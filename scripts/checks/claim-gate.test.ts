import { describe, expect, it } from 'vitest'
import { listSourceFiles } from './source-files'

// The static half of "nothing leaves the computer before Confirm": only the claim flow may mint a
// `ConfirmedClaim`, and neither the renderer nor the preload may reach into the main-process claim or
// OCR code. The runtime half is `assertConfirmedClaim` at the entry of the later search pipeline.

const files = listSourceFiles(['src'], ['.ts', '.tsx'])

const MINTER = 'confirmClaimText'
const MINT_ALLOWED_PATHS: readonly string[] = ['src/main/claim/confirmed-claim.ts', 'src/main/claim/claim-flow.ts']
const MINT_PATTERN = new RegExp(`\\b${MINTER}\\b`)

const SHARED_BY_NEITHER_SIDE = ['src/renderer/', 'src/preload/']
const MAIN_ONLY_SPECIFIER = /main\/(?:claim|ocr)/

// The fake OCR engine is test support that lives beside the real one; shipped code never imports it.
const FAKE_ENGINE_SPECIFIER = /(?:^|\/)fake-ocr-engine$/

// The module specifier of each import form: `from '…'`, `import('…')`, `import '…'`, `require('…')`.
const IMPORT_SPECIFIER =
  /\bfrom\s*(['"`])([^'"`\n]*)\1|\bimport\s*\(?\s*(['"`])([^'"`\n]*)\3|\brequire\s*\(\s*(['"`])([^'"`\n]*)\5/g

/** Each module specifier `text` imports, in order. */
function importSpecifiers(text: string): string[] {
  return Array.from(text.matchAll(IMPORT_SPECIFIER), (match) => match[2] ?? match[4] ?? match[6] ?? '')
}

/** Each import in `text` that names main-process claim or OCR code. */
function mainOnlyImports(text: string): string[] {
  return importSpecifiers(text).filter((specifier) => MAIN_ONLY_SPECIFIER.test(specifier))
}

describe('the claim gate', () => {
  it('scans the files it should, and the minter is visible to the matcher', () => {
    const minter = files.find((file) => file.path === 'src/main/claim/confirmed-claim.ts')
    expect(minter).toBeDefined()
    expect(MINT_PATTERN.test(minter?.text ?? '')).toBe(true)
    expect(files.some((file) => file.path.startsWith('src/renderer/'))).toBe(true)
    expect(files.some((file) => file.path.startsWith('src/preload/'))).toBe(true)
  })

  it('only the claim flow mints a ConfirmedClaim', () => {
    const minters = files
      .filter((file) => MINT_PATTERN.test(file.text))
      .map((file) => file.path)
      .filter((path) => !MINT_ALLOWED_PATHS.includes(path))
    expect(minters).toEqual([])
  })

  it('renderer and preload never import main claim or OCR code', () => {
    const violations = files
      .filter((file) => SHARED_BY_NEITHER_SIDE.some((prefix) => file.path.startsWith(prefix)))
      .flatMap((file) => mainOnlyImports(file.text).map((specifier) => `${file.path}: ${specifier}`))
    expect(violations).toEqual([])
  })

  it('no shipped code imports the fake OCR engine', () => {
    expect(files.some((file) => file.path === 'src/main/ocr/fake-ocr-engine.ts')).toBe(true)
    const importers = files
      .filter((file) => importSpecifiers(file.text).some((specifier) => FAKE_ENGINE_SPECIFIER.test(specifier)))
      .map((file) => file.path)
    expect(importers).toEqual([])
  })
})

describe('the fake engine matcher', () => {
  it('flags an import of the fake engine and spares similar names', () => {
    for (const specifier of ['./fake-ocr-engine', '../ocr/fake-ocr-engine', 'fake-ocr-engine']) {
      expect(FAKE_ENGINE_SPECIFIER.test(specifier), specifier).toBe(true)
    }
    for (const specifier of ['./ocr-engine', './fake-ocr-engine-helpers', './my-fake-ocr-engine']) {
      expect(FAKE_ENGINE_SPECIFIER.test(specifier), specifier).toBe(false)
    }
  })
})

describe('the minter matcher', () => {
  it('matches the whole identifier only', () => {
    expect(MINT_PATTERN.test('const result = confirmClaimText(text)')).toBe(true)
    expect(MINT_PATTERN.test("import { confirmClaimText } from './confirmed-claim'")).toBe(true)
    expect(MINT_PATTERN.test('onConfirmClaimText(text)')).toBe(false)
    expect(MINT_PATTERN.test('confirmClaimTextLater(text)')).toBe(false)
    expect(MINT_PATTERN.test('confirmClaim(text)')).toBe(false)
  })
})

describe('the main-only import matcher', () => {
  const flagged: readonly string[] = [
    "import { x } from '../../main/claim/claim-flow'",
    "import type { OcrEngine } from '../main/ocr/ocr-engine'",
    "export { y } from '../../main/claim/confirmed-claim'",
    "await import('../main/ocr/ocr-engine')",
    "import '../main/claim/side-effect'",
    "const mod = require('../../main/ocr/prepare-image')",
    'import {\n  x\n} from "../../main/claim/claim-flow"'
  ]

  const spared: readonly string[] = [
    "import { checkClaimText } from '../../shared/claim'",
    "import './claim.css'",
    "import { ClaimReview } from './claim/ClaimReview'",
    "import { COPY } from '../shared/copy'",
    "import { desktopCapturer } from 'electron'",
    "const mod = await import('./claim/ClaimReview')",
    "const claim = require('./main-claim')",
    "const label = 'main/claim is a path'"
  ]

  it('flags each import of main claim or OCR code it names', () => {
    for (const snippet of flagged) {
      expect(mainOnlyImports(snippet), snippet).not.toEqual([])
    }
  })

  it('spares code that only looks similar', () => {
    for (const snippet of spared) {
      expect(mainOnlyImports(snippet), snippet).toEqual([])
    }
  })

  it('reads the specifier of every import form', () => {
    expect(importSpecifiers("import a from './a'\nimport('./b')\nimport './c'\nrequire('./d')")).toEqual([
      './a',
      './b',
      './c',
      './d'
    ])
  })
})
