import { app, BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'
import { COPY } from '../shared/copy'
import { viewLook, type ViewId } from '../shared/views'
import { getRendererTarget } from './renderer-target'
import { currentWindowMaterial, windowLookOptions } from './window-material'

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

export type SecureWindowOptions = Omit<
  BrowserWindowConstructorOptions,
  'webPreferences' | 'show' | 'backgroundColor' | 'backgroundMaterial' | 'frame'
> & {
  view: ViewId
  showWhenReady?: boolean
  /**
   * Every window of the app is frameless: no OS border, title bar or buttons. `false` is the only value
   * this type accepts, so a window that asks for a frame does not compile. A window that is more than a
   * transient card draws its own title bar (`TitleBar` in the renderer) and answers `window:close`
   * (`handleWindowClose`).
   */
  frame?: false
}

/**
 * The only place a BrowserWindow is built. Caller options never reach webPreferences or show, and
 * the window look (background colour or material) comes from the view, never from the caller.
 * The window is always frameless: a new window needs nothing to get that, and none can forget it.
 */
export function createSecureWindow(options: SecureWindowOptions): BrowserWindow {
  if ('webPreferences' in options || 'show' in options) {
    throw new Error('createSecureWindow: webPreferences and show are fixed')
  }
  if ('backgroundColor' in options || 'backgroundMaterial' in options) {
    throw new Error('createSecureWindow: the window look is fixed')
  }

  const { view, showWhenReady = true, ...windowOptions } = options

  const look = windowLookOptions(viewLook(view), currentWindowMaterial())
  // A transparent overlay has no background colour to set.
  if (windowOptions.transparent) delete look.backgroundColor

  const window = new BrowserWindow({
    ...windowOptions,
    ...look,
    frame: false,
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
