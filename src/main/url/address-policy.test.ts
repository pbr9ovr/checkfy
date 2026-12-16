import { describe, expect, it } from 'vitest'
import {
  BLOCKED_IPV4_RANGES,
  classifyAddress,
  isPublicAddress,
  normalizeAddress,
  parseIpAddress
} from './address-policy'

/** Both ends of an IPv4 CIDR block, written without the address-policy code under test. */
function rangeEnds(cidr: string): { first: string; last: string } {
  const [base, bitsText] = cidr.split('/')
  const bits = Number(bitsText)
  const parts = base!.split('.').map(Number)
  const baseValue = ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0
  const size = 2 ** (32 - bits)
  const firstValue = baseValue
  const lastValue = baseValue + size - 1
  const toText = (value: number): string =>
    [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.')
  return { first: toText(firstValue), last: toText(lastValue) }
}

describe('BLOCKED_IPV4_RANGES', () => {
  it('lists the fifteen special-purpose blocks by name', () => {
    expect(BLOCKED_IPV4_RANGES.map((range) => range.cidr)).toEqual([
      '0.0.0.0/8',
      '10.0.0.0/8',
      '100.64.0.0/10',
      '127.0.0.0/8',
      '169.254.0.0/16',
      '172.16.0.0/12',
      '192.0.0.0/24',
      '192.0.2.0/24',
      '192.88.99.0/24',
      '192.168.0.0/16',
      '198.18.0.0/15',
      '198.51.100.0/24',
      '203.0.113.0/24',
      '224.0.0.0/4',
      '240.0.0.0/4'
    ])
    expect(BLOCKED_IPV4_RANGES.find((range) => range.cidr === '100.64.0.0/10')?.name).toBe(
      'shared-cgnat'
    )
    expect(BLOCKED_IPV4_RANGES.find((range) => range.cidr === '127.0.0.0/8')?.name).toBe(
      'loopback'
    )
  })

  it('refuses the first and last address of every entry', () => {
    for (const range of BLOCKED_IPV4_RANGES) {
      const { first, last } = rangeEnds(range.cidr)
      expect(classifyAddress(first), `${range.cidr} first ${first}`).toEqual({
        public: false,
        range: range.name
      })
      expect(isPublicAddress(first), `${range.cidr} first ${first}`).toBe(false)
      expect(isPublicAddress(last), `${range.cidr} last ${last}`).toBe(false)
    }
  })

  it('has public addresses just outside each entry', () => {
    for (const range of BLOCKED_IPV4_RANGES) {
      const { first, last } = rangeEnds(range.cidr)
      const toValue = (text: string): number =>
        text.split('.').reduce((acc, part) => acc * 256 + Number(part), 0)
      const toText = (value: number): string =>
        [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.')
      for (const neighbour of [toValue(first) - 1, toValue(last) + 1]) {
        if (neighbour < 0 || neighbour > 0xffffffff) continue
        const text = toText(neighbour)
        const inAnotherRange = BLOCKED_IPV4_RANGES.some((other) => {
          const ends = rangeEnds(other.cidr)
          return neighbour >= toValue(ends.first) && neighbour <= toValue(ends.last)
        })
        expect(isPublicAddress(text), `${range.cidr} neighbour ${text}`).toBe(!inAnotherRange)
      }
    }
  })
})

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0',
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.0.8',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::127.0.0.1',
    '::7f00:1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::1',
    '2002:7f00:1::',
    '2001::1',
    '2001:db8::1',
    '3fff::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
    '100::1'
  ])('%s is not public', (address) => {
    expect(isPublicAddress(address)).toBe(false)
    expect(classifyAddress(address).public).toBe(false)
  })

  it.each([
    '8.8.8.8',
    '93.184.215.14',
    '172.32.0.1',
    '100.128.0.1',
    '169.255.0.1',
    '2606:4700::1111',
    '2a00:1450:4001::1',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808'
  ])('%s is public', (address) => {
    expect(isPublicAddress(address)).toBe(true)
    expect(classifyAddress(address)).toEqual({ public: true })
  })

  it('never calls unparseable input public', () => {
    for (const text of [
      '127.000.000.001',
      '0x7f.0.0.1',
      '2130706433',
      '1.2.3',
      '256.1.1.1',
      'fe80::1%eth0',
      '1::2::3',
      '',
      'localhost'
    ]) {
      expect(isPublicAddress(text), text).toBe(false)
      expect(classifyAddress(text), text).toEqual({ public: false, range: 'unparseable' })
    }
  })

  it('accepts brackets on IPv6', () => {
    expect(isPublicAddress('[2606:4700::1111]')).toBe(true)
    expect(isPublicAddress('[::1]')).toBe(false)
    expect(isPublicAddress('[::ffff:7f00:1]')).toBe(false)
    expect(isPublicAddress('[::ffff:8.8.8.8]')).toBe(true)
    expect(isPublicAddress('[8.8.8.8]')).toBe(false)
    expect(isPublicAddress('[2606:4700::1111')).toBe(false)
    expect(isPublicAddress('2606:4700::1111]')).toBe(false)
  })

  it('names the range that refused an address', () => {
    expect(classifyAddress('169.254.169.254')).toEqual({ public: false, range: 'link-local' })
    expect(classifyAddress('::ffff:10.0.0.1')).toEqual({ public: false, range: 'private' })
    expect(classifyAddress('64:ff9b::7f00:1')).toEqual({ public: false, range: 'loopback' })
    expect(classifyAddress('::1')).toEqual({ public: false, range: 'ipv6-not-global' })
    expect(classifyAddress('2001:db8::1')).toEqual({ public: false, range: 'ipv6-not-global' })
    expect(classifyAddress('fe80::1')).toEqual({ public: false, range: 'ipv6-not-global' })
  })

  it('judges the edges of the IPv6 allow rule', () => {
    expect(isPublicAddress('1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')).toBe(false)
    expect(isPublicAddress('2000::1')).toBe(true)
    expect(isPublicAddress('3fff:fff:ffff::1')).toBe(false)
    expect(isPublicAddress('3fff:1000::1')).toBe(true)
    expect(isPublicAddress('2001:1ff::1')).toBe(false)
    expect(isPublicAddress('2001:200::1')).toBe(true)
    expect(isPublicAddress('2001:db9::1')).toBe(true)
    expect(isPublicAddress('2003::1')).toBe(true)
    expect(isPublicAddress('4000::1')).toBe(false)
    expect(isPublicAddress('::ffff:0:0')).toBe(false)
    expect(isPublicAddress('::8.8.8.8')).toBe(false)
  })
})

describe('parseIpAddress', () => {
  it('parses a canonical dotted quad into four bytes', () => {
    expect(parseIpAddress('8.8.4.4')).toEqual({ family: 4, bytes: Uint8Array.of(8, 8, 4, 4) })
    expect(parseIpAddress('0.0.0.0')).toEqual({ family: 4, bytes: Uint8Array.of(0, 0, 0, 0) })
    expect(parseIpAddress('255.255.255.255')?.bytes).toEqual(Uint8Array.of(255, 255, 255, 255))
  })

  it('parses IPv6 into sixteen bytes, with or without brackets, case-insensitively', () => {
    const loopback = parseIpAddress('::1')
    expect(loopback?.family).toBe(6)
    expect(loopback?.bytes).toHaveLength(16)
    expect(loopback?.bytes[15]).toBe(1)
    expect(parseIpAddress('[::1]')).toEqual(loopback)
    expect(parseIpAddress('0:0:0:0:0:0:0:1')).toEqual(loopback)
    expect(parseIpAddress('2606:4700::1111')?.bytes.slice(0, 4)).toEqual(
      Uint8Array.of(0x26, 0x06, 0x47, 0x00)
    )
    expect(parseIpAddress('FE80::ABCD')).toEqual(parseIpAddress('fe80::abcd'))
    expect(parseIpAddress('::')?.bytes).toEqual(new Uint8Array(16))
  })

  it('reads a dotted-quad tail in IPv6', () => {
    expect(parseIpAddress('::ffff:1.2.3.4')).toEqual(parseIpAddress('::ffff:102:304'))
    expect(parseIpAddress('64:ff9b::1.2.3.4')).toEqual(parseIpAddress('64:ff9b::102:304'))
    expect(parseIpAddress('1:2:3:4:5:6:1.2.3.4')?.bytes).toHaveLength(16)
  })

  it('refuses everything that is not a strict address', () => {
    for (const text of [
      '',
      ' ',
      'localhost',
      '1.2.3',
      '1.2.3.4.5',
      '256.1.1.1',
      '01.2.3.4',
      '1.2.3.04',
      '127.000.000.001',
      '0x7f.0.0.1',
      '2130706433',
      '1.2.3.-4',
      '1.2.3.',
      '.1.2.3',
      '1..2.3',
      '1.2.3.4 ',
      '1.2.3.4%eth0',
      'fe80::1%eth0',
      'fe80::1%',
      '1::2::3',
      ':::',
      ':1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7:',
      '1:2:3:4:5:6:7:8:9',
      '1:2:3:4:5:6:7',
      '12345::1',
      'g::1',
      '::1.2.3',
      '::1.2.3.4.5',
      '::01.2.3.4',
      '::256.1.1.1',
      '1.2.3.4::1',
      '::1.2.3.4:5',
      '1:2:3:4:5:6:7:1.2.3.4',
      '[::1',
      '::1]',
      '[[::1]]',
      '[1.2.3.4]'
    ]) {
      expect(parseIpAddress(text), JSON.stringify(text)).toBeNull()
    }
  })

  it('lets :: stand for one group of zeros but not for none', () => {
    expect(parseIpAddress('1:2:3:4:5:6:7::')?.bytes).toHaveLength(16)
    expect(parseIpAddress('::2:3:4:5:6:7:8')?.bytes).toHaveLength(16)
    expect(parseIpAddress('1:2:3:4:5:6:7:8::')).toBeNull()
    expect(parseIpAddress('1:2:3:4::5:6:7:8')).toBeNull()
  })
})

describe('normalizeAddress', () => {
  it('turns ::ffff:1.2.3.4 into 1.2.3.4 and lowercases IPv6', () => {
    expect(normalizeAddress('::ffff:1.2.3.4')).toBe('1.2.3.4')
    expect(normalizeAddress('::FFFF:1.2.3.4')).toBe('1.2.3.4')
    expect(normalizeAddress('::ffff:102:304')).toBe('1.2.3.4')
    expect(normalizeAddress('[::ffff:7f00:1]')).toBe('127.0.0.1')
    expect(normalizeAddress('2606:4700::ABCD')).toBe('2606:4700::abcd')
    expect(normalizeAddress('FE80::1')).toBe('fe80::1')
    expect(normalizeAddress('8.8.8.8')).toBe('8.8.8.8')
  })

  it('lowercases text it cannot parse and does not throw', () => {
    expect(normalizeAddress('FE80::1%ETH0')).toBe('fe80::1%eth0')
    expect(normalizeAddress('LocalHost')).toBe('localhost')
  })

  it('gives equal text for a mapped address and its dotted quad', () => {
    expect(normalizeAddress('::ffff:8.8.8.8')).toBe(normalizeAddress('8.8.8.8'))
  })
})
