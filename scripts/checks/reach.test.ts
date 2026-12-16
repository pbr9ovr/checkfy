import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COPY } from '../../src/shared/copy'
import { listSourceFiles, REPO_ROOT } from './source-files'

// Readers and writers that the plan's rules reach but no other test pins: the page title, where windows
// are made, and where IPC is wired.

type SourceFile = { path: string; text: string }

function pageTitle(html: string): string | null {
  const match = /<title>([^<]*)<\/title>/i.exec(html)
  return match === null ? null : match[1].trim()
}

/** Paths of the files whose text matches `pattern`, leaving out the files that may use it. */
function usesOutside(files: readonly SourceFile[], pattern: RegExp, allowed: readonly string[]): string[] {
  return files.filter((file) => pattern.test(file.text) && !allowed.includes(file.path)).map((file) => file.path)
}

const WINDOW_FILE = 'src/main/window.ts'
const MAIN_ENTRY = 'src/main/index.ts'
const IPC_FILES = ['src/main/ipc.ts', 'src/preload/bridge.ts', 'src/preload/index.ts']

const WINDOW_CONSTRUCTOR = /\bnew\s+(?:BrowserWindow|BaseWindow|BrowserView|WebContentsView)\s*\(/
const WEB_PREFERENCES = /\bwebPreferences\b/
const WINDOW_LOAD = /\.(?:loadURL|loadFile)\(/
const NEVER_USED = /<webview\b|\bwindow\.open\(/
const OPEN_EXTERNAL = /\bshell\.openExternal\b/
const IPC_WIRING = /\b(?:ipcMain|ipcRenderer|contextBridge)\b|\bwebContents\.send\(/

const files = listSourceFiles(['src', 'config', 'scripts'], ['.ts', '.tsx', '.html'])

describe('page title', () => {
  it('reads the title of a page', () => {
    expect(pageTitle('<head><TITLE> CHECKFY </TITLE></head>')).toBe('CHECKFY')
    expect(pageTitle('<head></head>')).toBeNull()
  })

  it('index.html carries the app name, the same as the window title and document.title', () => {
    const html = readFileSync(join(REPO_ROOT, 'src', 'renderer', 'index.html'), 'utf8')
    expect(pageTitle(html)).toBe(COPY.app.name)
  })

  it('package.json productName is the app name', () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { productName?: string }
    expect(manifest.productName).toBe(COPY.app.name)
  })
})

describe('window creation', () => {
  it('scans the files it should', () => {
    const paths = files.map((file) => file.path)
    expect(paths).toContain(WINDOW_FILE)
    expect(paths).toContain('src/renderer/index.html')
  })

  it('the patterns catch what they name and spare the safe forms', () => {
    for (const text of ['new BrowserWindow({})', 'new  BaseWindow (', 'new WebContentsView(opts)']) {
      expect(WINDOW_CONSTRUCTOR.test(text), text).toBe(true)
    }
    expect(WINDOW_CONSTRUCTOR.test('createSecureWindow({ view })')).toBe(false)
    expect(WINDOW_LOAD.test('win.loadFile(path)')).toBe(true)
    expect(WINDOW_LOAD.test('const loadFile = 1')).toBe(false)
    for (const text of ['<webview src="x">', 'window.open("x")']) {
      expect(NEVER_USED.test(text), text).toBe(true)
    }
    expect(NEVER_USED.test('webviewTag: false')).toBe(false)
    expect(OPEN_EXTERNAL.test('shell.openExternal(url)')).toBe(true)
    expect(OPEN_EXTERNAL.test('webviewTag: false')).toBe(false)
    expect(usesOutside([{ path: 'src/main/x.ts', text: 'new BrowserWindow({})' }], WINDOW_CONSTRUCTOR, [WINDOW_FILE])).toEqual([
      'src/main/x.ts'
    ])
  })

  it('only createSecureWindow builds a window or sets its web preferences', () => {
    expect(usesOutside(files, WINDOW_CONSTRUCTOR, [WINDOW_FILE])).toEqual([])
    expect(usesOutside(files, WEB_PREFERENCES, [WINDOW_FILE])).toEqual([])
  })

  it('only createSecureWindow loads a page', () => {
    expect(usesOutside(files, WINDOW_LOAD, [WINDOW_FILE])).toEqual([])
  })

  it('nothing opens a web view or a new window, and only the main entry opens an external page', () => {
    expect(files.map((file) => file.path)).toContain(MAIN_ENTRY)
    expect(usesOutside(files, NEVER_USED, [])).toEqual([])
    expect(usesOutside(files, OPEN_EXTERNAL, [MAIN_ENTRY])).toEqual([])
  })
})

describe('IPC wiring', () => {
  it('scans the files it should', () => {
    const paths = files.map((file) => file.path)
    for (const path of IPC_FILES) expect(paths).toContain(path)
  })

  it('only the contract files touch ipcMain, ipcRenderer, contextBridge or webContents.send', () => {
    expect(usesOutside(files, IPC_WIRING, IPC_FILES)).toEqual([])
  })

  it('the pattern catches each API and spares the type-only names', () => {
    for (const text of ['ipcMain.handle(', 'ipcRenderer.on(', 'contextBridge.exposeInMainWorld(', 'win.webContents.send(c)']) {
      expect(IPC_WIRING.test(text), text).toBe(true)
    }
    expect(IPC_WIRING.test("import type { IpcRenderer } from 'electron'")).toBe(false)
  })
})
