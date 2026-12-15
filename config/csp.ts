import type { Plugin } from 'vite'

export type CspMode = 'development' | 'production'

/**
 * The renderer gets no network access in production: every network call goes through the main
 * process, which keeps keys out of the renderer. Development adds only what the Vite dev server
 * needs: inline scripts and styles for the React refresh preamble and hot reload, and local
 * http and websocket connections.
 */
export function contentSecurityPolicy(mode: CspMode): string {
  const dev = mode === 'development'
  const directives = [
    "default-src 'none'",
    dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    dev ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    'img-src \'self\' data: blob:',
    "font-src 'self'",
    dev ? "connect-src 'self' ws://localhost:* http://localhost:*" : "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ]
  return directives.join('; ')
}

const HEAD_OPEN = /<head(?:\s[^>]*)?>/i

/**
 * Vite plugin that puts the policy in a `<meta http-equiv>` as the first child of `<head>`.
 * It runs after Vite's own tag injection (`order: 'post'`), so nothing lands before it.
 */
export function cspPlugin(): Plugin {
  return {
    name: 'checkfy-csp',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const policy = contentSecurityPolicy(ctx.server ? 'development' : 'production')
        const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`
        const head = HEAD_OPEN.exec(html)
        if (head === null) {
          throw new Error('checkfy-csp: the page has no <head> to put the policy in')
        }
        const end = head.index + head[0].length
        return html.slice(0, end) + meta + html.slice(end)
      }
    }
  }
}
