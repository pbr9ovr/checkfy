import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PALETTE } from '../shared/palette'
import { VIEW_IDS, viewLook } from '../shared/views'

const fakes = vi.hoisted(() => {
  const state = {
    isPackaged: false,
    target: { kind: 'file', path: 'C:/app/out/renderer/index.html' } as
      | { kind: 'file'; path: string }
      | { kind: 'dev-server'; url: string },
    material: 'none' as 'acrylic' | 'none',
    created: [] as FakeWindow[]
  }

  class FakeWindow {
    options: Record<string, unknown>
    shown = 0
    listeners = new Map<string, () => void>()
    loadURL = vi.fn(async (_url: string) => undefined)
    loadFile = vi.fn(async (_path: string, _options?: unknown) => undefined)

    constructor(options: Record<string, unknown>) {
      this.options = options
      state.created.push(this)
    }

    once(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }

    show() {
      this.shown += 1
    }

    emit(event: string) {
      this.listeners.get(event)?.()
    }
  }

  return { state, FakeWindow }
})

vi.mock('electron', () => ({
  BrowserWindow: fakes.FakeWindow,
  app: {
    get isPackaged() {
      return fakes.state.isPackaged
    }
  }
}))

vi.mock('./renderer-target', () => ({
  getRendererTarget: () => fakes.state.target
}))

// The real module reads os.release(); the test decides whether the build has the material.
vi.mock('./window-material', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./window-material')>()),
  currentWindowMaterial: () => fakes.state.material
}))

import { createSecureWindow, SECURE_WEB_PREFERENCES, type SecureWindowOptions } from './window'

const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.isPackaged = false
  fakes.state.material = 'none'
  fakes.state.target = { kind: 'file', path: 'C:/app/out/renderer/index.html' }
})

describe('createSecureWindow', () => {
  it('passes the hardened web preferences', () => {
    createSecureWindow({ view: 'shell' })

    expect(lastWindow().options.webPreferences).toEqual({
      ...SECURE_WEB_PREFERENCES,
      preload: join(__dirname, '../preload/index.js'),
      devTools: true
    })
    expect(lastWindow().options.webPreferences).toEqual({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      preload: join(__dirname, '../preload/index.js'),
      devTools: true
    })
  })

  it('turns devTools off when packaged', () => {
    fakes.state.isPackaged = true
    createSecureWindow({ view: 'shell' })

    expect(lastWindow().options.webPreferences).toMatchObject({ devTools: false })
  })

  it('rejects webPreferences and show overrides', () => {
    const message = 'createSecureWindow: webPreferences and show are fixed'

    expect(() =>
      createSecureWindow({ view: 'shell', webPreferences: { sandbox: false } } as never)
    ).toThrow(message)
    expect(() => createSecureWindow({ view: 'shell', show: true } as never)).toThrow(message)
    expect(fakes.state.created).toHaveLength(0)
  })

  it('keeps the fixed options when a caller passes extras', () => {
    const hostile = {
      view: 'shell',
      showWhenReady: true,
      title: 'Other',
      autoHideMenuBar: false,
      width: 640,
      nodeIntegration: true,
      sandbox: false,
      contextIsolation: false
    } as unknown as SecureWindowOptions

    createSecureWindow(hostile)

    const { options } = lastWindow()
    expect(options).toMatchObject({
      title: 'CHECKIFY',
      autoHideMenuBar: true,
      show: false,
      width: 640
    })
    expect(options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    })
    expect(options).not.toHaveProperty('view')
    expect(options).not.toHaveProperty('showWhenReady')
  })

  it('is created hidden and shown on ready-to-show', () => {
    createSecureWindow({ view: 'shell' })

    expect(lastWindow().options.show).toBe(false)
    expect(lastWindow().shown).toBe(0)

    lastWindow().emit('ready-to-show')

    expect(lastWindow().shown).toBe(1)
  })

  it('stays hidden when showWhenReady is false', () => {
    createSecureWindow({ view: 'shell', showWhenReady: false })

    lastWindow().emit('ready-to-show')

    expect(lastWindow().shown).toBe(0)
  })

  it('has a charcoal background unless transparent', () => {
    createSecureWindow({ view: 'shell' })
    expect(lastWindow().options.backgroundColor).toBe(PALETTE.charcoal)

    createSecureWindow({ view: 'shell', transparent: true })
    expect(lastWindow().options.transparent).toBe(true)
    expect(lastWindow().options).not.toHaveProperty('backgroundColor')
  })

  it('a glass view gets the acrylic material and no backgroundColor when the material is available', () => {
    fakes.state.material = 'acrylic'

    for (const view of VIEW_IDS.filter((id) => viewLook(id) === 'glass')) {
      createSecureWindow({ view })

      expect(lastWindow().options.backgroundMaterial, view).toBe('acrylic')
      expect(lastWindow().options, view).not.toHaveProperty('backgroundColor')
    }
    expect(fakes.state.created.length).toBeGreaterThan(0)
  })

  it('a glass view gets the charcoal background without the material', () => {
    createSecureWindow({ view: 'analysis' })

    expect(lastWindow().options.backgroundColor).toBe(PALETTE.charcoal)
    expect(lastWindow().options).not.toHaveProperty('backgroundMaterial')
  })

  it('the capture view never gets the material', () => {
    fakes.state.material = 'acrylic'
    createSecureWindow({ view: 'capture' })

    expect(lastWindow().options.backgroundColor).toBe(PALETTE.charcoal)
    expect(lastWindow().options).not.toHaveProperty('backgroundMaterial')
  })

  it('rejects backgroundColor and backgroundMaterial from callers', () => {
    const message = 'createSecureWindow: the window look is fixed'

    expect(() =>
      createSecureWindow({ view: 'shell', backgroundColor: '#000000' } as never)
    ).toThrow(message)
    expect(() =>
      createSecureWindow({ view: 'shell', backgroundMaterial: 'mica' } as never)
    ).toThrow(message)
    expect(fakes.state.created).toHaveLength(0)
  })

  it('loads the file target with the view as hash', () => {
    createSecureWindow({ view: 'shell' })

    expect(lastWindow().loadFile).toHaveBeenCalledWith('C:/app/out/renderer/index.html', {
      hash: 'shell'
    })
    expect(lastWindow().loadURL).not.toHaveBeenCalled()
  })

  it('loads the dev server URL with #view', () => {
    fakes.state.target = { kind: 'dev-server', url: 'http://localhost:5173' }
    createSecureWindow({ view: 'shell' })

    expect(lastWindow().loadURL).toHaveBeenCalledWith('http://localhost:5173#shell')
    expect(lastWindow().loadFile).not.toHaveBeenCalled()
  })

  it('returns the window it created', () => {
    expect(createSecureWindow({ view: 'shell' })).toBe(lastWindow())
  })
})
