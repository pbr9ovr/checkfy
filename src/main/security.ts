import type { Session, WebContents } from 'electron'

/** Denies every permission the renderer asks for or probes. */
export function hardenSession(
  ses: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>
): void {
  ses.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  ses.setPermissionCheckHandler(() => false)
}

/** Keeps a web contents on the app page: no new windows, no outside navigation, no webviews. */
export function applyNavigationGuards(
  contents: Pick<WebContents, 'setWindowOpenHandler' | 'on'>,
  isAllowedUrl: (url: string) => boolean
): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))

  contents.on('will-navigate', (event) => {
    if (!isAllowedUrl(event.url)) event.preventDefault()
  })
  contents.on('will-redirect', (event) => {
    if (!isAllowedUrl(event.url)) event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
}
