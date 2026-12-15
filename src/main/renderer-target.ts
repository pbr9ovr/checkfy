import { app } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export type RendererTarget = { kind: 'dev-server'; url: string } | { kind: 'file'; path: string }

/**
 * A packaged app never loads a URL taken from the environment: only an
 * unpackaged run with a dev server URL gets the dev-server target.
 */
export function resolveRendererTarget(input: {
  isPackaged: boolean
  devServerUrl: string | undefined
  mainDir: string
}): RendererTarget {
  if (!input.isPackaged && input.devServerUrl) {
    return { kind: 'dev-server', url: input.devServerUrl }
  }
  return { kind: 'file', path: join(input.mainDir, '../renderer/index.html') }
}

let cachedTarget: RendererTarget | undefined

export function getRendererTarget(): RendererTarget {
  cachedTarget ??= resolveRendererTarget({
    isPackaged: app.isPackaged,
    devServerUrl: process.env.ELECTRON_RENDERER_URL,
    mainDir: __dirname
  })
  return cachedTarget
}

function parseUrl(url: string): URL | undefined {
  try {
    return new URL(url)
  } catch {
    return undefined
  }
}

/** True only for the page the app itself loads; anything unparsable is false. */
export function isAppUrl(url: string, target: RendererTarget): boolean {
  const parsed = parseUrl(url)
  if (!parsed) return false

  if (target.kind === 'file') {
    parsed.hash = ''
    parsed.search = ''
    return parsed.href === pathToFileURL(target.path).href
  }

  const devOrigin = parseUrl(target.url)?.origin
  // An opaque origin serialises as 'null' and would match every file: URL.
  if (!devOrigin || devOrigin === 'null') return false
  return parsed.origin === devOrigin
}
