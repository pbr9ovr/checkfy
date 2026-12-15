import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ isPackaged: false }))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electron.isPackaged
    }
  }
}))

import { isAppUrl, resolveRendererTarget, type RendererTarget } from './renderer-target'

const mainDir = resolve('out', 'main')
const indexPath = join(mainDir, '../renderer/index.html')
const fileTarget: RendererTarget = { kind: 'file', path: indexPath }
const devTarget: RendererTarget = { kind: 'dev-server', url: 'http://localhost:5173' }

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  electron.isPackaged = false
})

describe('resolveRendererTarget', () => {
  it('packaged app ignores ELECTRON_RENDERER_URL', () => {
    const target = resolveRendererTarget({
      isPackaged: true,
      devServerUrl: 'http://localhost:5173',
      mainDir
    })

    expect(target).toEqual({ kind: 'file', path: join(mainDir, '../renderer/index.html') })
  })

  it('dev uses the dev server URL when set', () => {
    const target = resolveRendererTarget({
      isPackaged: false,
      devServerUrl: 'http://localhost:5173',
      mainDir
    })

    expect(target).toEqual({ kind: 'dev-server', url: 'http://localhost:5173' })
  })

  it('dev without URL falls back to the file', () => {
    for (const devServerUrl of [undefined, '']) {
      const target = resolveRendererTarget({ isPackaged: false, devServerUrl, mainDir })

      expect(target).toEqual({ kind: 'file', path: indexPath })
    }
  })
})

describe('getRendererTarget', () => {
  it('is built from the app, the environment and __dirname, and memoised', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    const first = await import('./renderer-target')

    expect(first.getRendererTarget()).toEqual({ kind: 'dev-server', url: 'http://localhost:5173' })

    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:9999')
    electron.isPackaged = true

    expect(first.getRendererTarget()).toBe(first.getRendererTarget())
    expect(first.getRendererTarget()).toEqual({ kind: 'dev-server', url: 'http://localhost:5173' })

    vi.resetModules()
    const second = await import('./renderer-target')

    expect(second.getRendererTarget()).toEqual({
      kind: 'file',
      path: join(__dirname, '../renderer/index.html')
    })
  })
})

describe('isAppUrl', () => {
  it('accepts the app file with a hash', () => {
    const url = pathToFileURL(indexPath).href

    expect(isAppUrl(url, fileTarget)).toBe(true)
    expect(isAppUrl(`${url}#shell`, fileTarget)).toBe(true)
    expect(isAppUrl(`${url}?x=1#shell`, fileTarget)).toBe(true)
  })

  it('rejects another file, https URLs, javascript: and garbage', () => {
    const otherFile = pathToFileURL(join(mainDir, '../renderer/other.html')).href

    expect(isAppUrl(otherFile, fileTarget)).toBe(false)
    expect(isAppUrl('https://example.com/', fileTarget)).toBe(false)
    expect(isAppUrl('javascript:alert(1)', fileTarget)).toBe(false)
    expect(isAppUrl('not a url', fileTarget)).toBe(false)
    expect(isAppUrl('', fileTarget)).toBe(false)
  })

  it('accepts the dev origin and rejects other origins', () => {
    expect(isAppUrl('http://localhost:5173/', devTarget)).toBe(true)
    expect(isAppUrl('http://localhost:5173/#shell', devTarget)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', devTarget)).toBe(false)
    expect(isAppUrl('https://localhost:5173/', devTarget)).toBe(false)
    expect(isAppUrl('http://example.com/', devTarget)).toBe(false)
    expect(isAppUrl(pathToFileURL(indexPath).href, devTarget)).toBe(false)
    expect(isAppUrl('not a url', devTarget)).toBe(false)
  })

  it('matches nothing for a dev target without a usable origin', () => {
    const opaque: RendererTarget = { kind: 'dev-server', url: 'file:///C:/app/index.html' }
    const broken: RendererTarget = { kind: 'dev-server', url: 'not a url' }

    expect(isAppUrl(pathToFileURL(indexPath).href, opaque)).toBe(false)
    expect(isAppUrl('http://localhost:5173/', broken)).toBe(false)
  })
})
