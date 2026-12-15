import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy, cspPlugin } from './csp'

function directive(policy: string, name: string): string {
  const found = policy.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `))
  if (found === undefined) {
    throw new Error(`directive ${name} missing from policy: ${policy}`)
  }
  return found
}

describe('contentSecurityPolicy', () => {
  it('production policy is strict', () => {
    const policy = contentSecurityPolicy('production')
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("script-src 'self'")
    expect(policy).toContain("connect-src 'self'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).toContain("base-uri 'none'")
    expect(policy).toContain("form-action 'none'")
    expect(policy).not.toContain('unsafe-inline')
    expect(policy).not.toContain('unsafe-eval')
    expect(policy).not.toContain('http:')
    expect(policy).not.toContain('https:')
  })

  it('development policy allows only the local dev server', () => {
    const policy = contentSecurityPolicy('development')
    const connect = directive(policy, 'connect-src')
    expect(connect).toContain('ws://localhost:*')
    expect(connect).toContain('http://localhost:*')
    expect(policy).not.toContain('unsafe-eval')
    expect(policy).not.toContain('https:')
    // Every remote origin in the policy is a localhost one.
    const origins = policy.match(/\b(?:https?|wss?):\/\/[^\s;]+/g) ?? []
    expect(origins.length).toBeGreaterThan(0)
    for (const origin of origins) {
      expect(origin).toMatch(/^(?:http|ws):\/\/localhost:\*$/)
    }
    expect(directive(policy, 'script-src')).toContain("'unsafe-inline'")
    expect(directive(policy, 'style-src')).toContain("'unsafe-inline'")
  })
})

type HtmlHook = (html: string, ctx: unknown) => unknown

function transformHook(): HtmlHook {
  const plugin = cspPlugin()
  const hook = plugin.transformIndexHtml
  if (typeof hook === 'function') {
    return hook as unknown as HtmlHook
  }
  if (hook !== undefined && typeof hook === 'object' && 'handler' in hook) {
    return hook.handler as unknown as HtmlHook
  }
  throw new Error('cspPlugin has no transformIndexHtml hook')
}

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>CHECKFY</title></head><body><div id="root"></div></body></html>'

describe('cspPlugin', () => {
  it('has a fixed name', () => {
    expect(cspPlugin().name).toBe('checkfy-csp')
  })

  it('plugin injects the meta first in head', () => {
    const run = transformHook()
    const cases = [
      { ctx: { path: '/index.html', filename: 'index.html', server: {} }, mode: 'development' },
      { ctx: { path: '/index.html', filename: 'index.html' }, mode: 'production' }
    ] as const

    for (const { ctx, mode } of cases) {
      const out = run(PAGE, ctx)
      expect(typeof out).toBe('string')
      const html = out as string
      // The meta is the very first thing after the opening <head> tag, and there is only one.
      const match = /<head[^>]*>(<meta\b[^>]*>)/.exec(html)
      expect(match).not.toBeNull()
      const meta = match?.[1] ?? ''
      expect(meta).toContain('http-equiv="Content-Security-Policy"')
      expect(meta).toContain(`content="${contentSecurityPolicy(mode)}"`)
      expect(html.match(/Content-Security-Policy/g)).toHaveLength(1)
      // The rest of the page is untouched.
      expect(html.replace(meta, '')).toBe(PAGE)
    }
  })
})
