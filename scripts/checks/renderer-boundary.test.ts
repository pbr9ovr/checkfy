import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  TOKENS_FILE,
  definedTokenNames,
  findDesignTokenViolations,
  formatDesignTokenViolations,
  type DesignTokenRule
} from './design-token-rules'
import { findPaletteViolations, formatViolations } from './palette-rules'
import { REPO_ROOT, listSourceFiles } from './source-files'

// The static half of "the renderer is only a view": it never reaches the main process, the preload stays
// narrow, and every design value (colour, spacing, radius, shadow, glass, motion) comes from the one tokens
// file instead of from a literal in a style sheet or in code.

const SOURCE_EXTS = ['.css', '.ts', '.tsx', '.html', '.svg']
const files = listSourceFiles(['src/renderer', 'src/preload'], SOURCE_EXTS)
const rendererFiles = files.filter((file) => file.path.startsWith('src/renderer/'))
const preloadFiles = files.filter((file) => file.path.startsWith('src/preload/'))

type SourceFile = { path: string; text: string }

// The module specifier of each import form: `from '…'`, `import('…')`, `import '…'`, `require('…')`.
const IMPORT_SPECIFIER =
  /\bfrom\s*(['"`])([^'"`\n]*)\1|\bimport\s*\(?\s*(['"`])([^'"`\n]*)\3|\brequire\s*\(\s*(['"`])([^'"`\n]*)\5/g

/** Each module specifier `text` imports, in order. */
function importSpecifiers(text: string): string[] {
  return Array.from(text.matchAll(IMPORT_SPECIFIER), (match) => match[2] ?? match[4] ?? match[6] ?? '')
}

/** A relative specifier as the repo-relative path it names; a package name stays as it is. */
function resolveSpecifier(filePath: string, specifier: string): string {
  return specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(filePath), specifier)) : specifier
}

function isCode(file: SourceFile): boolean {
  return /\.tsx?$/.test(file.path)
}

const MAIN_PATH = /^\/?src\/main(?:\/|$)/
const RENDERER_OR_SHARED_PATH = /^src\/(?:renderer|shared)(?:\/|$)/
const PRELOAD_OR_SHARED_PATH = /^src\/(?:preload|shared)(?:\/|$)/
const RENDERER_PACKAGES: ReadonlySet<string> = new Set(['react', 'react-dom/client'])

/** Each import in `file` that resolves under `src/main/`. */
function mainImports(file: SourceFile): string[] {
  return importSpecifiers(file.text).filter((specifier) => MAIN_PATH.test(resolveSpecifier(file.path, specifier)))
}

/** Each import in a renderer file that is not a renderer or shared file, `react` or `react-dom/client`. */
function rendererImportProblems(file: SourceFile): string[] {
  return importSpecifiers(file.text).filter((specifier) =>
    specifier.startsWith('.')
      ? !RENDERER_OR_SHARED_PATH.test(resolveSpecifier(file.path, specifier))
      : !RENDERER_PACKAGES.has(specifier)
  )
}

/** Each import in a preload file that is not a preload or shared file, or `electron`. */
function preloadImportProblems(file: SourceFile): string[] {
  return importSpecifiers(file.text).filter((specifier) =>
    specifier.startsWith('.')
      ? !PRELOAD_OR_SHARED_PATH.test(resolveSpecifier(file.path, specifier))
      : specifier !== 'electron'
  )
}

const STYLE_COLOUR_KEY =
  /\b(?:color|background|backgroundColor|border(?:Top|Right|Bottom|Left)?(?:Color)?|outline(?:Color)?|fill|stroke|boxShadow|textShadow|caretColor|accentColor|textDecorationColor)\s*:/
const STYLE_COLOUR_ASSIGN =
  /\.style\.(?:color|background\w*|border\w*|outline\w*|fill|stroke|boxShadow|textShadow)\s*=|\.style\.setProperty\s*\(/

function setsColourFromCode(text: string): boolean {
  return STYLE_COLOUR_KEY.test(text) || STYLE_COLOUR_ASSIGN.test(text)
}

function describeImports(found: Array<{ path: string; imports: string[] }>): string[] {
  return found.filter((entry) => entry.imports.length > 0).map((entry) => `${entry.path}: ${entry.imports.join(', ')}`)
}

describe('the scanned files', () => {
  it('scans the renderer and preload files, and leaves out tests and the renderer test helpers', () => {
    const paths = files.map((file) => file.path)
    expect(paths).toContain('src/renderer/App.tsx')
    expect(paths).toContain('src/renderer/styles/tokens.css')
    expect(paths).toContain('src/preload/bridge.ts')
    expect(paths).toContain('src/preload/index.ts')
    expect(paths.filter((path) => path.startsWith('src/renderer/test/'))).toEqual([])
    expect(paths.filter((path) => /\.(?:test|spec)\./.test(path))).toEqual([])
    expect(paths.every((path) => path.startsWith('src/renderer/') || path.startsWith('src/preload/'))).toBe(true)
  })
})

describe('imports across the process boundary', () => {
  it('the resolver catches every way into src/main', () => {
    const fixtures: Array<[string, string]> = [
      ['src/renderer/claim/X.tsx', "import { w } from '../../main/window'"],
      ['src/renderer/X.ts', "const m = await import('../main/x')"],
      ['src/renderer/result/x.ts', "const p = require('../../main/result/popup-window')"],
      ['src/preload/x.ts', "import { w } from '../main/window'"],
      ['src/renderer/X.ts', "import type { X } from '../main/check/adapters'"],
      ['src/renderer/X.ts', "import '../main/side-effect'"],
      ['src/renderer/X.ts', "import { x } from '../main'"]
    ]
    for (const [path, text] of fixtures) {
      expect(mainImports({ path, text }), text).toHaveLength(1)
    }
    expect(mainImports({ path: 'src/renderer/claim/X.tsx', text: "import { c } from '../../shared/check'" })).toEqual([])
    expect(mainImports({ path: 'src/renderer/X.ts', text: "import { c } from './main/inner'" })).toEqual([])
  })

  it('no renderer or preload file imports from src/main', () => {
    const found = describeImports(files.filter(isCode).map((file) => ({ path: file.path, imports: mainImports(file) })))
    expect(found).toEqual([])
  })

  it('renderer files import only renderer and shared files, CSS, react and react-dom/client', () => {
    const found = describeImports(
      rendererFiles.filter(isCode).map((file) => ({ path: file.path, imports: rendererImportProblems(file) }))
    )
    expect(found).toEqual([])

    const accepted = [
      "import { useState } from 'react'",
      "import { createRoot } from 'react-dom/client'",
      "import './claim.css'",
      "import '../styles/base.css'",
      "import type { CheckResult } from '../../shared/check'",
      "import { view } from './view'"
    ]
    for (const text of accepted) {
      expect(rendererImportProblems({ path: 'src/renderer/claim/X.tsx', text }), text).toEqual([])
    }
    const refused = [
      "import { ipc } from 'electron'",
      "import { readFileSync } from 'node:fs'",
      "import { join } from 'path'",
      "import x from 'lodash'",
      "import { jsx } from 'react/jsx-runtime'",
      "import { b } from '../../preload/bridge'",
      "import { c } from '../../../package.json'",
      "const m = require('electron')"
    ]
    for (const text of refused) {
      expect(rendererImportProblems({ path: 'src/renderer/claim/X.tsx', text }), text).toHaveLength(1)
    }
  })

  it('preload files import only preload and shared files and electron', () => {
    const found = describeImports(
      preloadFiles.filter(isCode).map((file) => ({ path: file.path, imports: preloadImportProblems(file) }))
    )
    expect(found).toEqual([])

    expect(preloadImportProblems({ path: 'src/preload/x.ts', text: "import { a } from 'electron'" })).toEqual([])
    expect(preloadImportProblems({ path: 'src/preload/x.ts', text: "import { a } from '../shared/ipc'" })).toEqual([])
    expect(preloadImportProblems({ path: 'src/preload/x.ts', text: "import { a } from './bridge'" })).toEqual([])
    for (const text of ["import { a } from 'node:fs'", "import { a } from '../renderer/bridge'", "import x from 'react'"]) {
      expect(preloadImportProblems({ path: 'src/preload/x.ts', text }), text).toHaveLength(1)
    }
  })
})

describe('colour in the renderer', () => {
  it('the renderer hard-codes no colour', () => {
    const violations = rendererFiles.flatMap(findPaletteViolations)
    expect(violations, formatViolations(violations)).toEqual([])
  })

  it('no inline style or style property sets a colour', () => {
    const hits = [
      'style={{ color: x }}',
      'style={{ backgroundColor: x }}',
      "style={{ border: '1px solid x' }}",
      'style={{ left: 1, background: x }}',
      'el.style.borderColor = x',
      "el.style.setProperty('color', x)"
    ]
    for (const text of hits) {
      expect(setsColourFromCode(text), text).toBe(true)
    }

    const overlayStyle =
      'style={{ left: r.x, top: r.y, width: r.w, height: r.h, backgroundImage: u, backgroundSize: s, backgroundPosition: p }}'
    expect(setsColourFromCode(overlayStyle)).toBe(false)
    expect(setsColourFromCode('style={{ borderRadius: 4 }}')).toBe(false)

    const found = rendererFiles.filter(isCode).filter((file) => setsColourFromCode(file.text))
    expect(found.map((file) => file.path)).toEqual([])
  })
})

describe('design values in the renderer', () => {
  const tokensCss = readFileSync(join(REPO_ROOT, 'src', 'renderer', 'styles', 'tokens.css'), 'utf8')
  const defined = definedTokenNames(tokensCss)
  // The fixture cases name tokens of their own, so they do not depend on what tokens.css holds today.
  const fixtureTokens: ReadonlySet<string> = new Set([
    '--color-gray',
    '--glass-fill',
    '--motion-fast',
    '--motion-open',
    '--motion-spring',
    '--motion-ease-out',
    '--radius-round',
    '--shadow-soft',
    '--space-1',
    '--space-2',
    '--space-3'
  ])
  const css = (text: string, path = 'src/renderer/x/x.css'): DesignTokenRule[] =>
    findDesignTokenViolations({ path, text }, fixtureTokens).map((violation) => violation.rule)

  it('renderer CSS takes spacing, radii, shadows, glass and motion from tokens', () => {
    const violations = rendererFiles.flatMap((file) => findDesignTokenViolations(file, defined))
    expect(violations, formatDesignTokenViolations(violations)).toEqual([])
  })

  it('the design-token rule catches raw values and spares tokens and keywords', () => {
    for (const declaration of [
      'padding: 8px',
      'transition: opacity 120ms ease',
      'transition-timing-function: cubic-bezier(0,0,1,1)',
      'border-radius: 4px',
      'box-shadow: 0 1px 2px x',
      'margin: -1px',
      'margin-top: 0.5em',
      'gap: 4px 12px',
      'padding: 0px',
      'border-top-left-radius: 50%',
      'text-shadow: 0 0 2px x',
      'animation: spin 1.4s linear infinite',
      'animation-duration: .4s',
      'transition-delay: 1s',
      'animation-timing-function: steps(4)',
      '-webkit-backdrop-filter: blur(20px)',
      'padding-inline: 2rem',
      'margin: var(--space-2) 3px',
      'padding: calc(var(--space-2) * 2)'
    ]) {
      expect(css(`a { ${declaration}; }`), declaration).toEqual(['raw-design-value'])
    }
    for (const declaration of [
      'padding: var(--space-2)',
      'margin: 0 auto',
      'margin-top: auto',
      'animation: x var(--motion-open) var(--motion-spring) both',
      'gap: 0',
      'gap: var(--space-2) var(--space-3)',
      'border-radius: var(--radius-round)',
      'box-shadow: var(--shadow-soft)',
      'box-shadow: none',
      'transition: none',
      'animation: none',
      'margin: 0 !important',
      'transition: opacity var(--motion-fast) var(--motion-ease-out)',
      'font-size: 13px',
      'width: 520px',
      'border: 1px solid var(--color-gray)',
      'top: 24px'
    ]) {
      expect(css(`a { ${declaration}; }`), declaration).toEqual([])
    }
  })

  it('reads declarations in every position and ignores comments and selectors', () => {
    const text = [
      '/* padding: 8px */',
      '@media (prefers-reduced-motion: reduce) {',
      '  .a { animation: none }',
      '  .b { margin: 4px }',
      '}',
      '.c:hover { gap: var(--space-2) }',
      '.d { padding: 0',
      '  8px }'
    ].join('\r\n')
    const found = findDesignTokenViolations({ path: 'src/renderer/x/x.css', text }, fixtureTokens)
    expect(found.map((violation) => [violation.rule, violation.line, violation.match])).toEqual([
      ['raw-design-value', 4, 'margin: 4px'],
      ['raw-design-value', 7, 'padding: 0 8px']
    ])
  })

  it('tokens are defined only in tokens.css', () => {
    expect(css('a { --space-1: 4px }')).toEqual(['token-defined-outside-tokens'])
    expect(css(':root{--glass-fill:#14191DD9}')).toEqual(['token-defined-outside-tokens'])
    expect(css('a { --color-mint: x }')).toEqual(['token-defined-outside-tokens'])
    expect(css('a { --motion-open : 1s }')).toEqual(['token-defined-outside-tokens'])
    expect(css("const s = { '--radius-sm': '4px' }", 'src/renderer/X.tsx')).toEqual(['token-defined-outside-tokens'])
    expect(css('/* --space-1: 4px */ a { margin: 0 }')).toEqual([])
    expect(css('a { --card-width: 4px }')).toEqual([])
    expect(findDesignTokenViolations({ path: TOKENS_FILE, text: ':root { --space-1: 4px }' }, fixtureTokens)).toEqual([])
  })

  it('a var() names a defined token', () => {
    expect(css('a { margin: var(--glass-fil) }')).toEqual(['unknown-design-token'])
    expect(css('a { color: var(--color-minty) }')).toEqual(['unknown-design-token'])
    expect(css('a { margin: var( --space-2 ) }')).toEqual([])
    expect(css('a { background: var(--glass-fill) }')).toEqual([])
    expect(css('a { margin: var(--space-2, var(--glass-fil)) }')).toEqual(['unknown-design-token'])
    expect(css('<div style={{ margin: "var(--glass-fil)" }} />', 'src/renderer/X.tsx')).toEqual(['unknown-design-token'])
    expect(css('<div style={{ margin: "var(--glass-fill)" }} />', 'src/renderer/X.tsx')).toEqual([])
    expect(css('/* var(--typo) */ a { margin: 0 }')).toEqual([])
    const found = findDesignTokenViolations(
      { path: 'src/renderer/x/x.css', text: 'a {\n  margin: var(--glass-fil);\n}' },
      fixtureTokens
    )
    expect(found[0]).toMatchObject({ file: 'src/renderer/x/x.css', line: 2, match: '--glass-fil' })
  })

  it('formats one line per violation', () => {
    const found = findDesignTokenViolations(
      { path: 'src/renderer/x/x.css', text: 'a { padding: 8px }\nb { --space-1: 4px }' },
      fixtureTokens
    )
    const lines = formatDesignTokenViolations(found).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^src\/renderer\/x\/x\.css:1 \[raw-design-value\] padding: 8px — \S/)
    expect(lines[1]).toMatch(/^src\/renderer\/x\/x\.css:2 \[token-defined-outside-tokens\] --space-1 — \S/)
    expect(formatDesignTokenViolations([])).toBe('')
  })

  it('tokens.css defines the space, radius, shadow, glass and motion tokens', () => {
    expect([...defined].filter((name) => !name.startsWith('--color-')).sort()).toEqual([
      '--glass-border',
      '--glass-border-width',
      '--glass-fill',
      '--motion-close',
      '--motion-ease-in',
      '--motion-ease-out',
      '--motion-fast',
      '--motion-indeterminate',
      '--motion-open',
      '--motion-open-scale',
      '--motion-open-shift',
      '--motion-spring',
      '--radius-lg',
      '--radius-md',
      '--radius-pill',
      '--radius-round',
      '--radius-sm',
      '--radius-window',
      '--shadow-soft',
      '--space-1',
      '--space-2',
      '--space-3',
      '--space-4',
      '--space-5',
      '--space-6',
      '--space-8'
    ])
    expect([...defined].filter((name) => name.startsWith('--color-')).sort()).toEqual([
      '--color-charcoal',
      '--color-gray',
      '--color-mint',
      '--color-offwhite'
    ])
  })
})
