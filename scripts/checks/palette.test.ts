import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PALETTE } from '../../src/shared/palette'
import {
  CSS_NAMED_COLOURS,
  TOKEN_FILES,
  findPaletteViolations,
  formatViolations,
  type PaletteRule
} from './palette-rules'
import { REPO_ROOT, listSourceFiles } from './source-files'

const TOKENS_CSS = 'src/renderer/styles/tokens.css'
const PALETTE_TS = 'src/shared/palette.ts'
const SOURCE_EXTS = ['.css', '.ts', '.tsx', '.html', '.svg']

function rulesOf(path: string, text: string): PaletteRule[] {
  return findPaletteViolations({ path, text }).map((violation) => violation.rule)
}

describe('findPaletteViolations: hex colours', () => {
  it('flags hex outside token files', () => {
    const found = findPaletteViolations({ path: 'src/renderer/styles/base.css', text: '.a{color:#fff}' })
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ rule: 'hex-outside-tokens', match: '#fff', line: 1 })
    expect(found[0].file).toBe('src/renderer/styles/base.css')
  })

  it('flags every hex length outside token files, in any case', () => {
    for (const hex of ['#abc', '#ABCD', '#aabbcc', '#AABBCCDD']) {
      expect(rulesOf('src/main/window.ts', `const c = '${hex}'`), hex).toEqual(['hex-outside-tokens'])
    }
  })

  it('does not treat ids, a bare #, or 5- and 7-digit runs as colours', () => {
    const text = [
      '#shell { margin: 0 }',
      '#root { margin: 0 }',
      "const hash = '#'",
      'const five = "#12345"',
      'const seven = "#1234567"',
      'const dashed = "#fff-x"',
      'const word = "#fffg"'
    ].join('\n')
    expect(rulesOf('src/renderer/styles/base.css', text)).toEqual([])
  })

  it('does not treat numeric HTML entities as colours', () => {
    expect(rulesOf('src/renderer/index.html', '<p>&#169; &#8212;</p>')).toEqual([])
  })

  it('flags off-palette hex in tokens.css', () => {
    const found = findPaletteViolations({ path: TOKENS_CSS, text: '--color-mint:#43D7B5' })
    expect(found.map((v) => v.rule)).toEqual(['hex-not-in-palette'])
    expect(found[0].match).toBe('#43D7B5')
  })

  it('flags off-palette hex in palette.ts, including alpha forms', () => {
    expect(rulesOf(PALETTE_TS, "mint: '#43D7B5'")).toEqual(['hex-not-in-palette'])
    expect(rulesOf(PALETTE_TS, "mint: '#43D7B4FF'")).toEqual(['hex-not-in-palette'])
    expect(rulesOf(TOKENS_CSS, '--color-mint: #4db')).toEqual(['hex-not-in-palette'])
  })

  it('accepts palette hex in any case', () => {
    for (const value of Object.values(PALETTE)) {
      for (const text of [value.toLowerCase(), value.toUpperCase()]) {
        expect(rulesOf(TOKENS_CSS, `--color-gray: ${text};`), text).toEqual([])
        expect(rulesOf(PALETTE_TS, `gray: '${text}'`), text).toEqual([])
      }
    }
    expect(rulesOf(TOKENS_CSS, '--color-mint: #43d7b4;\n--color-gray: #43D7B4;')).toEqual([])
  })

  it('allows an alpha variant of a palette colour in tokens.css only', () => {
    expect(rulesOf(TOKENS_CSS, '--glass-fill: #14191DD9;')).toEqual([])
    expect(rulesOf(TOKENS_CSS, '--glass-border: #f5f5f21f;')).toEqual([])
    expect(rulesOf(TOKENS_CSS, '--shadow-soft: 0 8px 24px #14191D66;')).toEqual([])
    expect(rulesOf(PALETTE_TS, "glass: '#14191DD9'")).toEqual(['hex-not-in-palette'])
    expect(rulesOf('src/renderer/x.css', 'a{color:#14191DD9}')).toEqual(['hex-outside-tokens'])
    expect(rulesOf(TOKENS_CSS, '--glass-fill: #123456AA;')).toEqual(['hex-not-in-palette'])
    expect(rulesOf(TOKENS_CSS, '--glass-fill: #14D9;')).toEqual(['hex-not-in-palette'])
  })

  it('does not flag the palette object key gray: in palette.ts', () => {
    expect(rulesOf(PALETTE_TS, "export const PALETTE = {\n  gray: '#8E8E8E'\n} as const")).toEqual([])
  })

  it('reports 1-based line numbers', () => {
    const found = findPaletteViolations({
      path: 'src/renderer/styles/base.css',
      text: 'a {\r\n  margin: 0;\r\n  color: #fff;\r\n}\r\n'
    })
    expect(found.map((v) => v.line)).toEqual([3])
  })
})

describe('findPaletteViolations: colour functions and gradients', () => {
  it('flags colour functions', () => {
    for (const fn of [
      'rgb(0 0 0)',
      'rgba(0,0,0,.5)',
      'hsl(0 0% 0%)',
      'hsla(0,0%,0%,1)',
      'hwb(0 0% 0%)',
      'lab(50% 0 0)',
      'lch(50% 0 0)',
      'oklab(0.5 0 0)',
      'oklch(0.5 0 0)',
      'color(srgb 1 1 1)',
      'color-mix(in srgb, red, blue)',
      'device-cmyk(0 0 0 1)'
    ]) {
      const found = findPaletteViolations({ path: 'src/renderer/styles/base.css', text: `a{background:${fn}}` })
      expect(
        found.map((v) => v.rule),
        fn
      ).toContain('colour-function')
    }
  })

  it('flags colour functions in token files too', () => {
    expect(rulesOf(TOKENS_CSS, '--color-mint: oklch(0.8 0.1 180);')).toEqual(['colour-function'])
  })

  it('keeps colour functions and gradients banned in tokens.css', () => {
    expect(rulesOf(TOKENS_CSS, '--glass-fill: rgba(20, 25, 29, 0.85);')).toEqual(['colour-function'])
    expect(rulesOf(TOKENS_CSS, '--glass-fill: linear-gradient(#14191D, #14191D);')).toEqual(['gradient'])
    expect(rulesOf(TOKENS_CSS, '--glass-fill: color-mix(in srgb, #14191D 85%, transparent);')).toEqual([
      'colour-function'
    ])
  })

  it('ignores getColor( and var(--color-x)', () => {
    expect(rulesOf('src/main/window.ts', 'const c = getColor(theme)\nfunction setColor(x) {}')).toEqual([])
    expect(rulesOf('src/renderer/styles/base.css', 'a{color:var(--color-gray)}')).toEqual([])
  })

  it('flags gradients', () => {
    for (const text of [
      'a{background:linear-gradient(#000, #fff)}',
      'a{background:repeating-radial-gradient(circle, red, blue)}',
      'a{background:conic-gradient(red, blue)}',
      'a{background:-webkit-gradient(linear, 0 0, 0 1)}',
      '<svg><linearGradient id="g"/></svg>',
      '<svg><radialGradient id="g"/></svg>'
    ]) {
      expect(rulesOf('src/renderer/styles/base.css', text), text).toContain('gradient')
    }
    const found = findPaletteViolations({
      path: 'src/renderer/styles/base.css',
      text: 'a{background:repeating-radial-gradient(circle, red, blue)}'
    })
    expect(found.find((v) => v.rule === 'gradient')?.match).toBe('repeating-radial-gradient(')
  })
})

describe('findPaletteViolations: named colours', () => {
  it('flags named colours in CSS', () => {
    const found = findPaletteViolations({ path: 'src/renderer/styles/base.css', text: 'a{\n  color: white;\n}' })
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ rule: 'named-colour', match: 'white', line: 2 })
  })

  it('flags named colours in any position and case of a CSS value', () => {
    for (const decl of [
      'border: 1px solid Red',
      'background: GRAY url(x.png)',
      'filter: drop-shadow(0 0 4px tomato)',
      'outline-color: rebeccapurple',
      'color: grey',
      '--accent: teal',
      'background: var(--color-gray, white)'
    ]) {
      expect(rulesOf('src/renderer/styles/base.css', `a{${decl}}`), decl).toEqual(['named-colour'])
    }
  })

  it('accepts var(--color-gray), quoted font names, property names, comments and url()', () => {
    const css = [
      '/* white on charcoal, never red */',
      'a {',
      '  color: var(--color-gray);',
      '  border-color: var(--color-mint);',
      '  white-space: nowrap;',
      '  font-family: "Segoe UI Variable", \'Segoe UI\', sans-serif;',
      '  content: "red";',
      '  background: url(red.png);',
      '  color: transparent;',
      '  fill: currentColor;',
      '}',
      'a:not(.red):hover { color: var(--color-offwhite) }',
      '@media (prefers-color-scheme: dark) { a { color: var(--color-offwhite) } }'
    ].join('\n')
    expect(rulesOf('src/renderer/styles/base.css', css)).toEqual([])
  })

  it('flags named colours in inline style attributes and style blocks', () => {
    expect(rulesOf('src/renderer/index.html', '<div style="color: red; margin: 0">x</div>')).toEqual([
      'named-colour'
    ])
    expect(rulesOf('src/renderer/shell/Shell.tsx', "const h = '<p style=\"background:white\"></p>'")).toEqual([
      'named-colour'
    ])
    expect(rulesOf('src/renderer/index.html', '<style>\n  body { background: black }\n</style>')).toEqual([
      'named-colour'
    ])
    expect(rulesOf('src/renderer/index.html', '<div style="font-family: \'Segoe UI\'; margin: 0"></div>')).toEqual(
      []
    )
  })

  it('flags named-colour string literals', () => {
    const found = findPaletteViolations({ path: 'src/renderer/shell/Shell.tsx', text: '<rect fill="red" />' })
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ rule: 'named-colour', match: 'red' })
    expect(rulesOf('src/main/window.ts', "const c = 'Gray'")).toEqual(['named-colour'])
    expect(rulesOf('src/main/window.ts', 'const c = "WHITE"')).toEqual(['named-colour'])
    expect(rulesOf('src/renderer/logo.svg', '<circle stroke="navy"/>')).toEqual(['named-colour'])
    expect(rulesOf('src/renderer/index.html', '<meta name="theme-color" content="black">')).toEqual([
      'named-colour'
    ])
  })

  it('does not flag strings that merely contain a colour word', () => {
    const text = [
      "const a = 'red flag'",
      "const b = 'grayscale'",
      "const c = 'transparent'",
      "const d = 'currentColor'",
      '// the gray area, the red line',
      'const gray = 1',
      'const e = { gray: 1 }'
    ].join('\n')
    expect(rulesOf('src/main/x.ts', text)).toEqual([])
  })

  it('has the CSS Color 4 named colours, without transparent and currentcolor', () => {
    expect(CSS_NAMED_COLOURS.size).toBe(148)
    for (const name of ['aliceblue', 'yellowgreen', 'rebeccapurple', 'gray', 'grey', 'black', 'white', 'red']) {
      expect(CSS_NAMED_COLOURS.has(name), name).toBe(true)
    }
    for (const name of ['transparent', 'currentcolor', 'charcoal', 'offwhite', 'mint']) {
      expect(CSS_NAMED_COLOURS.has(name), name).toBe(false)
    }
    for (const name of CSS_NAMED_COLOURS) {
      expect(name).toBe(name.toLowerCase())
    }
  })
})

describe('findPaletteViolations: tokens', () => {
  it('flags unknown tokens', () => {
    const found = findPaletteViolations({
      path: 'src/renderer/styles/base.css',
      text: 'a{color:var(--color-blue)}'
    })
    expect(found.map((v) => [v.rule, v.match])).toEqual([['unknown-token', '--color-blue']])
  })

  it('flags --color-* definitions outside tokens.css', () => {
    expect(rulesOf('src/renderer/styles/base.css', ':root{--color-accent: #fff}')).toContain('unknown-token')
    expect(rulesOf('src/renderer/styles/base.css', ':root{--color-gray: var(--color-mint)}')).toEqual([
      'unknown-token'
    ])
    expect(rulesOf('src/renderer/shell/Shell.tsx', "const s = { '--color-mint': 'x' }")).toEqual(['unknown-token'])
  })

  it('flags unknown tokens inside tokens.css and tokens that differ only in case', () => {
    expect(rulesOf(TOKENS_CSS, '--color-accent: #43D7B4;')).toEqual(['unknown-token'])
    expect(rulesOf('src/renderer/styles/base.css', 'a{color:var(--color-Gray)}')).toEqual(['unknown-token'])
  })

  it('accepts the four tokens in references and in tokens.css', () => {
    const css = ':root{--color-charcoal:#14191D;--color-offwhite:#F5F5F2;--color-mint:#43D7B4;--color-gray:#8E8E8E}'
    expect(rulesOf(TOKENS_CSS, css)).toEqual([])
    expect(
      rulesOf(
        'src/renderer/styles/base.css',
        'a{color:var(--color-charcoal);b:var( --color-offwhite );c:var(--color-mint);d:var(--color-gray)}'
      )
    ).toEqual([])
    expect(rulesOf(PALETTE_TS, "export const T = { gray: '--color-gray' }")).toEqual([])
  })
})

describe('formatViolations', () => {
  it('gives one line per violation', () => {
    const found = findPaletteViolations({
      path: 'src/renderer/styles/base.css',
      text: 'a{color:#fff}\nb{color:white}'
    })
    const lines = formatViolations(found).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^src\/renderer\/styles\/base\.css:1 \[hex-outside-tokens\] #fff — \S/)
    expect(lines[1]).toMatch(/^src\/renderer\/styles\/base\.css:2 \[named-colour\] white — \S/)
  })

  it('is empty when there is nothing to report', () => {
    expect(formatViolations([])).toBe('')
  })
})

describe('listSourceFiles', () => {
  it('returns the repository root with the platform separators', () => {
    expect(existsSync(join(REPO_ROOT, 'package.json'))).toBe(true)
  })

  it('returns sorted repo-relative POSIX paths with the file text', () => {
    const files = listSourceFiles(['src'], SOURCE_EXTS)
    const paths = files.map((file) => file.path)
    expect(paths).toEqual([...paths].sort())
    expect(paths.every((path) => !path.includes('\\') && !path.startsWith('/'))).toBe(true)
    const tokens = files.find((file) => file.path === TOKENS_CSS)
    expect(tokens?.text).toBe(readFileSync(join(REPO_ROOT, 'src', 'renderer', 'styles', 'tokens.css'), 'utf8'))
  })

  it('is not vacuous, and skips tests, specs and the renderer test helpers', () => {
    const paths = listSourceFiles(['src'], SOURCE_EXTS).map((file) => file.path)
    expect(paths.length).toBeGreaterThan(10)
    expect(paths).toContain(TOKENS_CSS)
    expect(paths).toContain(PALETTE_TS)
    expect(paths).toContain('src/renderer/App.tsx')
    expect(paths.filter((path) => path.startsWith('src/renderer/test/'))).toEqual([])
    expect(paths.filter((path) => /\.(test|spec)\./.test(path))).toEqual([])
    expect(paths.filter((path) => path.endsWith('.test.ts'))).toEqual([])
  })

  it('keeps only the requested extensions', () => {
    const css = listSourceFiles(['src'], ['.css']).map((file) => file.path)
    expect(css).toContain(TOKENS_CSS)
    expect(css.every((path) => path.endsWith('.css'))).toBe(true)
    expect(listSourceFiles(['src/shared'], ['.css'])).toEqual([])
  })

  it('walks several directories and accepts a trailing slash', () => {
    const paths = listSourceFiles(['src/shared/', 'scripts\\checks'], ['.ts']).map((file) => file.path)
    expect(paths).toContain(PALETTE_TS)
    expect(paths).toContain('scripts/checks/palette-rules.ts')
    expect(paths).not.toContain('scripts/checks/palette.test.ts')
  })
})

describe('the repository palette', () => {
  it('names the token files the rules treat as the only home of hex values', () => {
    expect([...TOKEN_FILES]).toEqual([PALETTE_TS, TOKENS_CSS])
  })

  it('repository source uses the palette only', () => {
    const violations = listSourceFiles(['src'], SOURCE_EXTS).flatMap(findPaletteViolations)
    expect(violations, formatViolations(violations)).toEqual([])
  })

  it('tokens.css defines exactly the four colour tokens with the PALETTE values', () => {
    const css = readFileSync(join(REPO_ROOT, 'src', 'renderer', 'styles', 'tokens.css'), 'utf8')
    const defined = new Map<string, string>()
    for (const match of css.matchAll(/(--color-[\w-]+)\s*:\s*([^;}]+)/g)) {
      defined.set(match[1], match[2].trim().toLowerCase())
    }
    expect([...defined.keys()].sort()).toEqual([
      '--color-charcoal',
      '--color-gray',
      '--color-mint',
      '--color-offwhite'
    ])
    expect(defined.get('--color-charcoal')).toBe(PALETTE.charcoal.toLowerCase())
    expect(defined.get('--color-offwhite')).toBe(PALETTE.offwhite.toLowerCase())
    expect(defined.get('--color-mint')).toBe(PALETTE.mint.toLowerCase())
    expect(defined.get('--color-gray')).toBe(PALETTE.gray.toLowerCase())
  })

  it('every hex in tokens.css is a palette colour or an alpha variant of one', () => {
    const css = readFileSync(join(REPO_ROOT, 'src', 'renderer', 'styles', 'tokens.css'), 'utf8')
    const palette = new Set(Object.values(PALETTE).map((hex) => hex.toLowerCase()))
    const hexes = css.match(/#[0-9a-f]+/gi) ?? []
    expect(hexes.length).toBeGreaterThan(4)
    for (const hex of hexes) {
      expect([7, 9], hex).toContain(hex.length)
      expect(palette.has(hex.slice(0, 7).toLowerCase()), hex).toBe(true)
    }
  })

  it('base.css overrides UA colours', () => {
    const css = readFileSync(join(REPO_ROOT, 'src', 'renderer', 'styles', 'base.css'), 'utf8')
    expect(css).toMatch(/::selection\s*\{/)
    expect(css).toMatch(/:focus-visible\s*\{/)
    expect(css).toMatch(/accent-color\s*:/)
    expect(css).toMatch(/scrollbar-color\s*:/)
  })
})
