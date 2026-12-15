import { app, BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'
import { COPY } from '../shared/copy'
import { PALETTE } from '../shared/palette'
import type { ViewId } from '../shared/views'
import { getRendererTarget } from './renderer-target'

export const SECURE_WEB_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false
} as const

export type SecureWindowOptions = Omit<BrowserWindowConstructorOptions, 'webPreferences' | 'show'> & {
  view: ViewId
  showWhenReady?: boolean
}

/** The only place a BrowserWindow is built. Caller options never reach webPreferences or show. */
export function createSecureWindow(options: SecureWindowOptions): BrowserWindow {
  if ('webPreferences' in options || 'show' in options) {
    throw new Error('createSecureWindow: webPreferences and show are fixed')
  }

  const { view, showWhenReady = true, ...windowOptions } = options

  const window = new BrowserWindow({
    ...windowOptions,
    // A transparent overlay has no background to set.
    ...(windowOptions.transparent ? {} : { backgroundColor: PALETTE.charcoal }),
    title: COPY.app.name,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
      preload: join(__dirname, '../preload/index.js'),
      devTools: !app.isPackaged
    }
  })

  if (showWhenReady) {
    window.once('ready-to-show', () => window.show())
  }

  const target = getRendererTarget()
  if (target.kind === 'dev-server') {
    void window.loadURL(`${target.url}#${view}`)
  } else {
    void window.loadFile(target.path, { hash: view })
  }

  return window
}
