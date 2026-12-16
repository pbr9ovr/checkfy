import { PALETTE } from '../../src/shared/palette'

export type PaletteRule =
  | 'hex-outside-tokens'
  | 'hex-not-in-palette'
  | 'colour-function'
  | 'gradient'
  | 'named-colour'
  | 'unknown-token'

export interface PaletteViolation {
  file: string
  line: number
  rule: PaletteRule
  match: string
  message: string
}

const TOKENS_CSS = 'src/renderer/styles/tokens.css'

export const TOKEN_FILES: readonly string[] = ['src/shared/palette.ts', TOKENS_CSS]

const PALETTE_TOKEN_NAMES: ReadonlySet<string> = new Set([
  '--color-charcoal',
  '--color-offwhite',
  '--color-mint',
  '--color-gray'
])

const PALETTE_HEX: ReadonlySet<string> = new Set(Object.values(PALETTE).map((hex) => hex.toLowerCase()))

// CSS Color 4 named colours. `transparent` and `currentcolor` are left out on purpose: they are allowed.
export const CSS_NAMED_COLOURS: ReadonlySet<string> = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
    'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace ' +
    'olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred ' +
    'papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue ' +
    'saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey ' +
    'snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow ' +
    'yellowgreen'
  ).split(' ')
)

const NAME_ALTERNATION = [...CSS_NAMED_COLOURS].join('|')

// A hex literal ends at a character that is neither a word character nor `-`, so ids such as #shell, a bare
// '#', and 5- or 7-digit runs do not match. `&#169;` is an HTML character reference, not a colour.
const HEX_LITERAL = /(?<!&)#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![\w-])/gi
const COLOUR_FUNCTION =
  /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color|device-cmyk)\(/gi
const GRADIENT_CALL = /[\w-]*gradient\(/gi
const GRADIENT_ELEMENT = /<(?:linear|radial)gradient/gi
const NAMED_COLOUR_WORD = new RegExp(`(?<![\\w-])(?:${NAME_ALTERNATION})(?![\\w-])`, 'gi')
const NAMED_COLOUR_STRING = new RegExp(`(["'\`])(${NAME_ALTERNATION})\\1`, 'gi')
const TOKEN_REFERENCE = /var\(\s*(--color-[\w-]*)/gi
const TOKEN_DEFINITION = /(?<![\w-])(--color-[\w-]*)["']?\s*:/gi

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g
const CSS_STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g
const CSS_URL = /url\([^)]*\)/gi
const CSS_VAR_NAME = /var\(\s*--[\w-]*/gi
const CSS_DECLARATION_HEAD = /^\s*(?:--[\w-]*|-?[a-z_][\w-]*)\s*:/i
const STYLE_ATTRIBUTE = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi

interface Hit {
  rule: PaletteRule
  index: number
  match: string
  message: string
}

function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? '' : path.slice(dot).toLowerCase()
}

// Replaces each match with spaces, keeping newlines, so indexes and line numbers stay those of the original.
function blank(text: string, pattern: RegExp): string {
  return text.replace(pattern, (found) => found.replace(/[^\n]/g, ' '))
}

// `#RRGGBBAA` whose `RRGGBB` is a PALETTE colour: the translucent glass values. Only tokens.css may use one.
function isPaletteAlpha(hex: string): boolean {
  return hex.length === 9 && PALETTE_HEX.has(hex.slice(0, 7).toLowerCase())
}

// Named colours in the values of CSS declarations. Selectors, property names, comments, quoted strings, url()
// calls and the custom-property name of a var() call are never scanned; a var() fallback value is.
function declarationNamedColours(css: string): Array<{ match: string; index: number }> {
  const text = blank(blank(blank(blank(css, CSS_COMMENT), CSS_STRING), CSS_URL), CSS_VAR_NAME)
  const hits: Array<{ match: string; index: number }> = []
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    const ch = i < text.length ? text[i] : ';'
    if (ch !== ';' && ch !== '{' && ch !== '}') continue
    if (ch !== '{') {
      const chunk = text.slice(start, i)
      const head = CSS_DECLARATION_HEAD.exec(chunk)
      if (head) {
        const valueStart = start + head[0].length
        for (const found of chunk.slice(head[0].length).matchAll(NAMED_COLOUR_WORD)) {
          hits.push({ match: found[0], index: valueStart + found.index })
        }
      }
    }
    start = i + 1
  }
  return hits
}

function inlineStyleNamedColours(text: string): Array<{ match: string; index: number }> {
  const hits: Array<{ match: string; index: number }> = []
  for (const attribute of text.matchAll(STYLE_ATTRIBUTE)) {
    const value = attribute[1] ?? attribute[2]
    const valueStart = attribute.index + attribute[0].length - 1 - value.length
    for (const hit of declarationNamedColours(value)) {
      hits.push({ match: hit.match, index: valueStart + hit.index })
    }
  }
  return hits
}

function styleBlockNamedColours(text: string): Array<{ match: string; index: number }> {
  const hits: Array<{ match: string; index: number }> = []
  for (const block of text.matchAll(STYLE_BLOCK)) {
    const blockStart = block.index + block[0].indexOf('>') + 1
    for (const hit of declarationNamedColours(block[1])) {
      hits.push({ match: hit.match, index: blockStart + hit.index })
    }
  }
  return hits
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}

export function findPaletteViolations(file: { path: string; text: string }): PaletteViolation[] {
  const path = file.path.replace(/\\/g, '/')
  const { text } = file
  const ext = extensionOf(path)
  const isTokenFile = TOKEN_FILES.includes(path)
  const hits: Hit[] = []

  const add = (rule: PaletteRule, index: number, match: string, message: string): void => {
    hits.push({ rule, index, match, message })
  }

  for (const found of text.matchAll(HEX_LITERAL)) {
    if (!isTokenFile) {
      add(
        'hex-outside-tokens',
        found.index,
        found[0],
        'Hex colours belong only in src/shared/palette.ts and src/renderer/styles/tokens.css; use a --color-* token.'
      )
    } else if (!PALETTE_HEX.has(found[0].toLowerCase()) && !(path === TOKENS_CSS && isPaletteAlpha(found[0]))) {
      add('hex-not-in-palette', found.index, found[0], 'Not one of the four PALETTE colours.')
    }
  }

  for (const found of text.matchAll(COLOUR_FUNCTION)) {
    add('colour-function', found.index, found[0], 'Colour functions are not allowed; use a --color-* token.')
  }

  // Only tokens.css may define a gradient, and only for the glass highlights; everywhere else the palette is flat.
  if (path !== TOKENS_CSS) {
    for (const pattern of [GRADIENT_CALL, GRADIENT_ELEMENT]) {
      for (const found of text.matchAll(pattern)) {
        add(
          'gradient',
          found.index,
          found[0],
          'Gradients are not allowed outside tokens.css; the palette is flat. Use a --glass-* highlight token.'
        )
      }
    }
  }

  const namedColourMessage = 'CSS named colours are not allowed; use a --color-* token.'
  if (ext === '.css') {
    for (const hit of declarationNamedColours(text)) {
      add('named-colour', hit.index, hit.match, namedColourMessage)
    }
  } else if (['.ts', '.tsx', '.html', '.svg'].includes(ext)) {
    for (const found of text.matchAll(NAMED_COLOUR_STRING)) {
      if (CSS_NAMED_COLOURS.has(found[2].toLowerCase())) {
        add('named-colour', found.index + 1, found[2], namedColourMessage)
      }
    }
    for (const hit of inlineStyleNamedColours(text)) {
      add('named-colour', hit.index, hit.match, namedColourMessage)
    }
    if (ext === '.html' || ext === '.svg') {
      for (const hit of styleBlockNamedColours(text)) {
        add('named-colour', hit.index, hit.match, namedColourMessage)
      }
    }
  }

  for (const found of text.matchAll(TOKEN_REFERENCE)) {
    if (!PALETTE_TOKEN_NAMES.has(found[1])) {
      add(
        'unknown-token',
        found.index + found[0].length - found[1].length,
        found[1],
        'Not a palette token; use --color-charcoal, --color-offwhite, --color-mint or --color-gray.'
      )
    }
  }

  for (const found of text.matchAll(TOKEN_DEFINITION)) {
    if (!PALETTE_TOKEN_NAMES.has(found[1])) {
      add(
        'unknown-token',
        found.index,
        found[1],
        'Not a palette token; the palette is --color-charcoal, --color-offwhite, --color-mint and --color-gray.'
      )
    } else if (path !== TOKENS_CSS) {
      add('unknown-token', found.index, found[1], `Palette tokens are defined only in ${TOKENS_CSS}.`)
    }
  }

  return hits
    .sort((a, b) => a.index - b.index)
    .map((hit) => ({
      file: path,
      line: lineOf(text, hit.index),
      rule: hit.rule,
      match: hit.match,
      message: hit.message
    }))
}

export function formatViolations(v: PaletteViolation[]): string {
  return v.map((x) => `${x.file}:${x.line} [${x.rule}] ${x.match} — ${x.message}`).join('\n')
}
