export const TOKENS_FILE = 'src/renderer/styles/tokens.css'

export const TOKEN_PREFIXES = ['--color-', '--space-', '--radius-', '--shadow-', '--glass-', '--motion-'] as const

// Properties whose value comes from a token: spacing, radii, shadows, transitions, animations and the blur
// behind a window. Font sizes, widths, heights and positions are not design tokens.
export const TOKEN_ONLY_PROPERTIES: readonly RegExp[] = [
  /^margin(?:-[\w-]+)?$/,
  /^padding(?:-[\w-]+)?$/,
  /^(?:row-|column-)?gap$/,
  /^border(?:-[a-z]+){0,2}-radius$/,
  /^(?:box|text)-shadow$/,
  /^transition(?:-duration|-delay|-timing-function)?$/,
  /^animation(?:-duration|-delay|-timing-function)?$/,
  /^(?:-webkit-)?backdrop-filter$/
]

export type DesignTokenRule = 'raw-design-value' | 'token-defined-outside-tokens' | 'unknown-design-token'

export interface DesignTokenViolation {
  file: string
  line: number
  rule: DesignTokenRule
  match: string
  message: string
}

const RAW_VALUE_MESSAGE = 'Use a --space-*, --radius-*, --shadow-*, --glass-* or --motion-* token from tokens.css.'

// The custom-property name of a token definition, also as a quoted key: `--space-1: 4px`, `'--space-1': '4px'`.
const TOKEN_DEFINITION = new RegExp(`(?<![\\w-])((?:${TOKEN_PREFIXES.join('|')})[\\w-]*)["']?\\s*:`, 'g')
const ANY_DEFINITION = /(?<![\w-])(--[\w-]+)["']?\s*:/g
const VAR_REFERENCE = /var\(\s*(--[\w-]+)/g

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g
const CSS_STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g
const CSS_URL = /url\([^)]*\)/gi
const CSS_DECLARATION_HEAD = /^\s*(-?[a-z_][\w-]*)\s*:/i

// A number that is not part of a name or a hex colour: `8px`, `-1px`, `.5`, `1.4s`, `50%`, `0px`.
const NUMBER = /(?<![\w.#-])[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z%]*/gi
const RAW_EASING = /(?<![\w-])(?:cubic-bezier|steps)\(/i

const NAME_SCANNED = ['.css', '.ts', '.tsx', '.html']

function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? '' : path.slice(dot).toLowerCase()
}

// Replaces each match with spaces, keeping newlines, so indexes and line numbers stay those of the original.
function blank(text: string, pattern: RegExp): string {
  return text.replace(pattern, (found) => found.replace(/[^\n]/g, ' '))
}

function withoutCssNoise(css: string): string {
  return blank(blank(blank(css, CSS_COMMENT), CSS_STRING), CSS_URL)
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}

// Removes every var(...) call, nested parentheses and fallback included.
function withoutVarCalls(value: string): string {
  let out = ''
  let i = 0
  while (i < value.length) {
    if (/^var\(/i.test(value.slice(i, i + 4)) && !/[\w-]/.test(value[i - 1] ?? ' ')) {
      let depth = 0
      let end = i + 3
      for (; end < value.length; end++) {
        if (value[end] === '(') depth++
        else if (value[end] === ')' && --depth === 0) break
      }
      out += ' '
      i = end + 1
    } else {
      out += value[i]
      i++
    }
  }
  return out
}

function hasRawDesignValue(value: string): boolean {
  const rest = withoutVarCalls(value)
  if (RAW_EASING.test(rest)) return true
  return Array.from(rest.matchAll(NUMBER)).some((found) => found[0] !== '0')
}

// Each declaration of a style sheet, with the index of its property name. Selectors and at-rule preludes
// (the text before a `{`) are not declarations.
function declarations(css: string): Array<{ name: string; value: string; index: number }> {
  const text = withoutCssNoise(css)
  const found: Array<{ name: string; value: string; index: number }> = []
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    const ch = i < text.length ? text[i] : ';'
    if (ch !== ';' && ch !== '{' && ch !== '}') continue
    if (ch !== '{') {
      const chunk = text.slice(start, i)
      const head = CSS_DECLARATION_HEAD.exec(chunk)
      if (head) {
        found.push({
          name: head[1].toLowerCase(),
          value: chunk.slice(head[0].length),
          index: start + head[0].indexOf(head[1])
        })
      }
    }
    start = i + 1
  }
  return found
}

/** The names of the custom properties tokens.css defines. */
export function definedTokenNames(tokensCss: string): Set<string> {
  const names = new Set<string>()
  for (const found of blank(tokensCss, CSS_COMMENT).matchAll(ANY_DEFINITION)) names.add(found[1])
  return names
}

export function findDesignTokenViolations(
  file: { path: string; text: string },
  definedTokens: ReadonlySet<string>
): DesignTokenViolation[] {
  const path = file.path.replace(/\\/g, '/')
  if (path === TOKENS_FILE) return []
  const ext = extensionOf(path)
  const isCss = ext === '.css'
  const text = isCss ? blank(file.text, CSS_COMMENT) : file.text
  const hits: Array<{ rule: DesignTokenRule; index: number; match: string; message: string }> = []

  if (isCss) {
    for (const declaration of declarations(file.text)) {
      if (!TOKEN_ONLY_PROPERTIES.some((property) => property.test(declaration.name))) continue
      if (!hasRawDesignValue(declaration.value)) continue
      hits.push({
        rule: 'raw-design-value',
        index: declaration.index,
        match: `${declaration.name}: ${declaration.value.trim().replace(/\s+/g, ' ')}`,
        message: RAW_VALUE_MESSAGE
      })
    }
  }

  if (NAME_SCANNED.includes(ext)) {
    for (const found of text.matchAll(TOKEN_DEFINITION)) {
      hits.push({
        rule: 'token-defined-outside-tokens',
        index: found.index,
        match: found[1],
        message: `Design tokens are defined only in ${TOKENS_FILE}.`
      })
    }
    for (const found of text.matchAll(VAR_REFERENCE)) {
      if (definedTokens.has(found[1])) continue
      hits.push({
        rule: 'unknown-design-token',
        index: found.index + found[0].length - found[1].length,
        match: found[1],
        message: `Not a token defined in ${TOKENS_FILE}; check the name.`
      })
    }
  }

  return hits
    .sort((a, b) => a.index - b.index)
    .map((hit) => ({
      file: path,
      line: lineOf(file.text, hit.index),
      rule: hit.rule,
      match: hit.match,
      message: hit.message
    }))
}

export function formatDesignTokenViolations(v: DesignTokenViolation[]): string {
  return v.map((x) => `${x.file}:${x.line} [${x.rule}] ${x.match} — ${x.message}`).join('\n')
}
