import { app, nativeTheme, session } from 'electron'
import { COPY } from '../shared/copy'
import { registerAppIpc } from './app-info'
import { isSupportedPlatform } from './platform'
import { getRendererTarget, isAppUrl } from './renderer-target'
import { applyNavigationGuards, hardenSession } from './security'
import { applyUserDataOverride } from './user-data'
import { createSecureWindow } from './window'

function start(): void {
  applyUserDataOverride(process.env, (name, path) => app.setPath(name, path))
  app.enableSandbox()

  // Every web contents gets the guards, so no window can escape them.
  app.on('web-contents-created', (_event, contents) => {
    applyNavigationGuards(contents, (url) => isAppUrl(url, getRendererTarget()))
  })

  void app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'
    hardenSession(session.defaultSession)
    registerAppIpc()
    createSecureWindow({ view: 'shell', width: 720, height: 480, minWidth: 480, minHeight: 320 })
  })

  app.on('window-all-closed', () => app.quit())
}

if (isSupportedPlatform()) {
  start()
} else {
  console.error(COPY.app.windowsOnly)
  app.exit(1)
}
