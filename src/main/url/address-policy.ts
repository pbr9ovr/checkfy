// Which IP addresses a fetched page may be reached at. Hand-written and pure:
// it opens no socket and imports no Node module, so any code that must refuse
// a private address can reuse it. Anything it cannot parse counts as not public.

export type ParsedAddress = { family: 4 | 6; bytes: Uint8Array }

const DECIMAL_OCTET = /^(?:0|[1-9][0-9]{0,2})$/
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/

function parseIpv4(text: string): Uint8Array | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const bytes = new Uint8Array(4)
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i]!
    if (!DECIMAL_OCTET.test(part)) return null
    const value = Number(part)
    if (value > 255) return null
    bytes[i] = value
  }
  return bytes
}

function parseHexGroups(text: string): number[] | null {
  if (text === '') return []
  const groups: number[] = []
  for (const group of text.split(':')) {
    if (!HEX_GROUP.test(group)) return null
    groups.push(parseInt(group, 16))
  }
  return groups
}

/** Eight 16-bit groups, from `::` shorthand and an optional dotted-quad tail. No brackets, no zone id. */
function parseIpv6(text: string): Uint8Array | null {
  let body = text
  if (body.includes('.')) {
    const tailStart = body.lastIndexOf(':') + 1
    const tail = parseIpv4(body.slice(tailStart))
    if (tailStart === 0 || tail === null) return null
    const high = ((tail[0]! << 8) | tail[1]!).toString(16)
    const low = ((tail[2]! << 8) | tail[3]!).toString(16)
    body = `${body.slice(0, tailStart)}${high}:${low}`
  }
  if (!body.includes(':')) return null

  const halves = body.split('::')
  if (halves.length > 2) return null
  const head = parseHexGroups(halves[0]!)
  if (head === null) return null
  let groups: number[]
  if (halves.length === 1) {
    if (head.length !== 8) return null
    groups = head
  } else {
    const rest = parseHexGroups(halves[1]!)
    if (rest === null) return null
    const missing = 8 - head.length - rest.length
    if (missing < 1) return null
    groups = [...head, ...new Array<number>(missing).fill(0), ...rest]
  }

  const bytes = new Uint8Array(16)
  groups.forEach((group, i) => {
    bytes[i * 2] = group >> 8
    bytes[i * 2 + 1] = group & 255
  })
  return bytes
}

/**
 * Reads an address strictly. IPv4 is a canonical dotted quad only. IPv6 may be
 * wrapped in one pair of brackets and may end in a dotted quad. A zone id, a
 * leading zero, a number-only host or any other spelling gives `null`.
 */
export function parseIpAddress(text: string): ParsedAddress | null {
  const opens = text.startsWith('[')
  const closes = text.endsWith(']')
  if (opens || closes) {
    if (!opens || !closes || text.length < 2) return null
    const bytes = parseIpv6(text.slice(1, -1))
    return bytes === null ? null : { family: 6, bytes }
  }
  if (text.includes(':')) {
    const bytes = parseIpv6(text)
    return bytes === null ? null : { family: 6, bytes }
  }
  const bytes = parseIpv4(text)
  return bytes === null ? null : { family: 4, bytes }
}

/** IPv4 blocks that are not globally reachable public addresses. */
export const BLOCKED_IPV4_RANGES: ReadonlyArray<{ cidr: string; name: string }> = [
  { cidr: '0.0.0.0/8', name: 'this-network' },
  { cidr: '10.0.0.0/8', name: 'private' },
  { cidr: '100.64.0.0/10', name: 'shared-cgnat' },
  { cidr: '127.0.0.0/8', name: 'loopback' },
  { cidr: '169.254.0.0/16', name: 'link-local' },
  { cidr: '172.16.0.0/12', name: 'private' },
  { cidr: '192.0.0.0/24', name: 'ietf-protocol' },
  { cidr: '192.0.2.0/24', name: 'documentation' },
  { cidr: '192.88.99.0/24', name: '6to4-relay' },
  { cidr: '192.168.0.0/16', name: 'private' },
  { cidr: '198.18.0.0/15', name: 'benchmarking' },
  { cidr: '198.51.100.0/24', name: 'documentation' },
  { cidr: '203.0.113.0/24', name: 'documentation' },
  { cidr: '224.0.0.0/4', name: 'multicast' },
  { cidr: '240.0.0.0/4', name: 'reserved' }
]

function ipv4Value(bytes: Uint8Array): number {
  return ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0
}

const COMPILED_IPV4_RANGES: ReadonlyArray<{ base: number; shift: number; name: string }> =
  BLOCKED_IPV4_RANGES.map(({ cidr, name }) => {
    const [base, bits] = cidr.split('/')
    return { base: ipv4Value(parseIpv4(base!)!), shift: 32 - Number(bits), name }
  })

/** The name of the blocked block holding the address, or `null` when it is public. */
function blockedIpv4Name(bytes: Uint8Array): string | null {
  const value = ipv4Value(bytes)
  for (const { base, shift, name } of COMPILED_IPV4_RANGES) {
    if (((value ^ base) >>> shift) === 0) return name
  }
  return null
}

const NOT_GLOBAL = 'ipv6-not-global'

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, i) => bytes[i] === value)
}

function isIpv4Mapped(bytes: Uint8Array): boolean {
  return hasPrefix(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])
}

function isNat64(bytes: Uint8Array): boolean {
  return hasPrefix(bytes, [0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])
}

/** An IPv6 address is public only inside 2000::/3 and outside the special-purpose blocks cut from it. */
function blockedIpv6Name(bytes: Uint8Array): string | null {
  if (isIpv4Mapped(bytes) || isNat64(bytes)) return blockedIpv4Name(bytes.subarray(12))
  if ((bytes[0]! & 0xe0) !== 0x20) return NOT_GLOBAL
  const [b0, b1, b2, b3] = bytes
  if (b0 === 0x20 && b1 === 0x01 && (b2! & 0xfe) === 0) return NOT_GLOBAL // 2001::/23, includes Teredo
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x0d && b3 === 0xb8) return NOT_GLOBAL // 2001:db8::/32
  if (b0 === 0x20 && b1 === 0x02) return NOT_GLOBAL // 2002::/16, 6to4
  if (b0 === 0x3f && b1 === 0xff && (b2! & 0xf0) === 0) return NOT_GLOBAL // 3fff::/20
  return null
}

/** Whether `text` is a public address, and when it is not, the name of the block that refused it. */
export function classifyAddress(text: string): { public: true } | { public: false; range: string } {
  const parsed = parseIpAddress(text)
  if (parsed === null) return { public: false, range: 'unparseable' }
  const range = parsed.family === 4 ? blockedIpv4Name(parsed.bytes) : blockedIpv6Name(parsed.bytes)
  return range === null ? { public: true } : { public: false, range }
}

export function isPublicAddress(text: string): boolean {
  return classifyAddress(text).public
}

/**
 * Lowercases an address, and writes an IPv4-mapped IPv6 address as its dotted
 * quad, so the text of a socket address can be compared with a checked one.
 */
export function normalizeAddress(text: string): string {
  const parsed = parseIpAddress(text)
  if (parsed !== null && parsed.family === 6 && isIpv4Mapped(parsed.bytes)) {
    return Array.from(parsed.bytes.subarray(12)).join('.')
  }
  return text.toLowerCase()
}
