import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  nativeTheme,
  net,
  session,
  shell,
  type Tray
} from 'electron'
import { dirname, join } from 'node:path'
import { APP_ID } from '../shared/app-id'
import { COPY } from '../shared/copy'
import { registerAppIpc } from './app-info'
import { createCaptureMessages } from './capture/acknowledge'
import { createCaptureController, type RegionCapturedHandler } from './capture/capture-controller'
import { captureDisplayFrames, electronCaptureDeps, watchDisplayChanges } from './capture/frames'
import { openOverlayWindow } from './capture/overlay-window'
import { createCheckBroadcaster } from './check/check-ipc'
import { createCheckService } from './check/check-service'
import { createSmokeAdapterRegistry } from './check/check-smoke'
import { createClaimFlow } from './claim/claim-flow'
import { createClaimSmokeRecorder, installClaimSmokeHooks } from './claim/claim-smoke-hooks'
import { cursorWorkArea, disableSpellChecker, openClaimReviewWindow } from './claim/claim-window'
import { registerHistoryHandlers } from './history/history-ipc'
import { createHistoryRecorder, createCheckAndRecord } from './history/history-recorder'
import { createHistoryStore, historyDirPath } from './history/history-store'
import { sendEvent } from './ipc'
import { createAppTray, keepRunningWithoutWindows, trayTooltipFor } from './lifecycle'
import { registerModelIpc } from './models/model-ipc'
import { createModelSelection } from './models/model-selection'
import { readClaimText } from './ocr/ocr-engine'
import { createOcrPreprocessor, electronImageFactory } from './ocr/prepare-image'
import { createTesseractOcrEngine, resolveTesseractPaths } from './ocr/tesseract-engine'
import { isSupportedPlatform } from './platform'
import { credentialEnvNames, loadProvidersConfig } from './providers/config'
import { createCredentialSource, readDevEnvText } from './providers/credentials'
import { createAdapterRegistry } from './providers/registry'
import { getRendererTarget, isAppUrl } from './renderer-target'
import { applyNavigationGuards, hardenSession } from './security'
import { createSettingsStore, settingsFilePath } from './settings-store'
import { createAnalysisWindow } from './result/analysis-window'
import { createLatestResult } from './result/latest-result'
import { citationUrls, openCitationLink } from './result/link-opener'
import { createPopupWindow } from './result/popup-window'
import { createResultPresenter } from './result/result-presenter'
import { createSmokeLinkRecorder, installResultSmokeHooks } from './result/result-smoke'
import { createStatusWindow } from './result/status-window'
import { readSnippingKeySetting } from './shortcuts/print-screen-setting'
import { createShortcutManager } from './shortcuts/shortcut-manager'
import { registerShortcutIpc } from './shortcuts/shortcut-ipc'
import { createShellCapture } from './shell-capture'
import { registerShellHandlers } from './shell-ipc'
import { createShellWindow } from './shell-window'
import { createReviewSources } from './review-sources'
import { createSmokeRecorder, installSmokeHooks, smokeHooksEnabled } from './smoke-hooks'
import { fetchPage } from './url/page-fetch'
import { createNodePageTransport } from './url/page-request'
import { createUrlClaimService } from './url/url-claim-service'
import { registerUrlHandlers } from './url/url-ipc'
import { createSmokePageTransport } from './url/url-smoke'
import { applyUserDataOverride } from './user-data'

// Held at module level so the tray icon is not garbage-collected.
let tray: Tray | null = null

function start(): void {
  // Windows identifies the app by its AppUserModelID (taskbar, Start Menu shortcut), so it is set before anything else.
  app.setAppUserModelId(APP_ID)
  // Electron names the userData folder after the app name, which is now CHECKIFY. Settings and History stay in
  // the folder the app has always used. Before the override below, so an isolated smoke folder still wins.
  app.setPath('userData', join(app.getPath('appData'), 'CHECKFY'))
  applyUserDataOverride(process.env, (name, path) => app.setPath(name, path))
  app.enableSandbox()

  // After the userData override, so an isolated userData also isolates the lock.
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  // Every web contents gets the guards, so no window can escape them.
  app.on('web-contents-created', (_event, contents) => {
    applyNavigationGuards(contents, (url) => isAppUrl(url, getRendererTarget()))
  })

  void app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark'
    hardenSession(session.defaultSession)
    disableSpellChecker(session.defaultSession)
    registerAppIpc()

    const settings = createSettingsStore({ filePath: settingsFilePath(app.getPath('userData')) })
    // Touches no file until it is first used, so launch is unchanged.
    const history = createHistoryStore({ dir: historyDirPath(app.getPath('userData')) })
    const historyRecorder = createHistoryRecorder({
      store: history,
      enabled: () => settings.get().historyEnabled,
      log: (message) => console.warn(message)
    })
    const messages = createCaptureMessages((options) => dialog.showMessageBox(options))
    const smoke = smokeHooksEnabled(process.env, app.isPackaged) ? createSmokeRecorder() : null

    // The worker starts on the first read, so launch time and the window count are unchanged.
    const ocr = createTesseractOcrEngine({
      paths: resolveTesseractPaths({
        isPackaged: app.isPackaged,
        packageDir: (name) => dirname(require.resolve(`${name}/package.json`))
      }),
      preprocess: createOcrPreprocessor(electronImageFactory())
    })
    const claimSmoke = smoke ? createClaimSmokeRecorder() : null

    // Nothing here calls a provider: the first provider call happens after a Confirm. Check URL only opens the
    // page the user pasted, and sends nothing from it before a Confirm. A smoke run reads no `.env` and uses
    // fixed fake adapters, so it cannot reach a real provider.
    const providers = loadProvidersConfig()
    const credentials = createCredentialSource({
      env: process.env,
      names: providers ? credentialEnvNames(providers) : [],
      devEnvText: smoke ? null : readDevEnvText({ isPackaged: app.isPackaged, appPath: app.getAppPath() })
    })
    // The one place the real environment reaches the claude-cli driver: PATH, APPDATA, USERPROFILE, ComSpec and
    // the optional CHECKFY_CLAUDE_PATH override. The registry itself never reads the environment.
    const registry = smoke
      ? createSmokeAdapterRegistry()
      : createAdapterRegistry({ config: providers, credentials, claudeCli: { env: process.env } })
    // Before the shell opens, so the panel's first `model:list` call has a handler.
    const models = createModelSelection({ settings })
    registerModelIpc({ models })
    const checks = createCheckService({
      registry,
      // The model-selection line: the check reads the stored choice here. Keep it one line.
      selectModelId: () => models.selectedModelId(),
      isOnline: smoke ? () => true : () => net.isOnline(),
      publish: createCheckBroadcaster(() => BrowserWindow.getAllWindows()),
      secrets: () => credentials.values()
    })

    // The result display: the latest result lives in memory, and the result popup, the status window and
    // the analysis window follow the check events. A smoke run swaps the real link opener for a recorder,
    // so no browser opens.
    const latest = createLatestResult()
    const smokeLinks = smoke ? createSmokeLinkRecorder() : null
    const analysis = createAnalysisWindow({
      getState: latest.get,
      openLink: (url) =>
        openCitationLink(url, {
          allowedUrls: () => citationUrls(latest.get()),
          openExternal: smokeLinks ? smokeLinks.openExternal : (target) => shell.openExternal(target),
          log: (message) => console.warn(message)
        })
    })
    const status = createStatusWindow({
      getState: latest.get,
      openAnalysis: () => presenter.openAnalysis(),
      cancelCheck: (checkId) => checks.cancel(checkId),
      workArea: cursorWorkArea
    })
    const popup = createPopupWindow({
      getState: latest.get,
      openAnalysis: () => presenter.openAnalysis(),
      workArea: cursorWorkArea
    })
    const presenter = createResultPresenter({ latest, popup, status, analysis })
    // Before any check can run: a check starts only after a Confirm, so the first event is never missed.
    checks.subscribe(presenter.handle)
    if (smokeLinks) {
      installResultSmokeHooks(globalThis as unknown as Record<string, unknown>, {
        openedLinks: smokeLinks.opened
      })
    }
    // Also before the windows close: `will-quit` comes after them, and a check that finishes in between
    // would open a status window that the quit then waits for. `dispose` is safe to call twice.
    app.on('before-quit', () => presenter.dispose())
    app.on('will-quit', () => presenter.dispose())

    // The hand-off: a confirmed claim starts one check with its text only; its result goes to the app windows,
    // then to History.
    const onClaimConfirmed = createCheckAndRecord({
      run: (claim) => checks.run(claim),
      recorder: historyRecorder
    })
    const claims = createClaimFlow({
      readClaimText: (image) => readClaimText(ocr, image),
      openReviewWindow: (reviewSession) =>
        openClaimReviewWindow(reviewSession, { workArea: cursorWorkArea() }),
      onClaimConfirmed: claimSmoke ? claimSmoke.wrap(onClaimConfirmed) : onClaimConfirmed,
      showCaptureNotice: messages.showCaptureNotice
    })

    // Check URL: the page the user pasted becomes the headline of a shared review. A smoke run serves two fixed
    // pages from memory, so it opens no socket and needs no loopback exception.
    const pageTransport = smoke ? createSmokePageTransport() : createNodePageTransport()
    // The page's review opens through `reviews`, declared below and used only once a page arrives, so a saved
    // check that is being read for a re-check can tell that a review opened while it waited.
    const urlClaims = createUrlClaimService({
      fetchPage: (url, signal) => fetchPage(url, { transport: pageTransport, signal }),
      openReview: (text) => reviews.openPageReview(text)
    })
    // Every other way to open a review (a capture, Check Text) ends a pending page request, so a page that
    // arrives late never replaces the review the user opened after asking for it.
    const reviews = createReviewSources({ claims, urlClaims })

    // The hand-off: a captured region is read and checked at once, with no review.
    const onRegionCaptured: RegionCapturedHandler = reviews.handleCapture

    // A capture started from the shell's button hides the shell and gets it back when the capture ends.
    // The three objects below refer to each other only inside closures, so their order here is free.
    const shellCapture = createShellCapture({
      startCapture: () => capture.start(),
      isCapturing: () => capture.isActive(),
      shellWindow: () => shellWindow.current(),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    })

    const capture = createCaptureController({
      captureFrames: () => captureDisplayFrames(electronCaptureDeps()),
      openOverlay: openOverlayWindow,
      onRegionCaptured: smoke ? smoke.wrap(onRegionCaptured) : onRegionCaptured,
      showCaptureError: messages.showCaptureError,
      watchDisplays: watchDisplayChanges,
      onSessionEnd: () => shellCapture.sessionEnded()
    })

    // The shell answers its own channels on its own window, and gets no `claim:confirm`. History's channels
    // and its citation links are the shell's too. A saved check checked again opens the shared review
    // through `reviews`, so it ends a pending page request like every other opener; the person confirms
    // there before anything is sent. A smoke run records a citation link instead of opening a browser.
    const shellWindow = createShellWindow({
      registerHandlers: [
        (contents) =>
          registerShellHandlers(contents, {
            startCapture: () => shellCapture.start(),
            reviewText: (text) => reviews.reviewText(text),
            settings,
            getResultState: latest.get,
            cancelCheck: (checkId) => checks.cancel(checkId)
          }),
        (contents) => registerUrlHandlers(contents, { fetchClaim: (url) => reviews.fetchPageClaim(url) }),
        (contents) =>
          registerHistoryHandlers(contents, {
            store: history,
            beginRecheck: () => reviews.beginRecheck(),
            openCitation: (url, allowedUrls) =>
              openCitationLink(url, {
                allowedUrls: () => allowedUrls,
                openExternal: smokeLinks ? smokeLinks.openExternal : (target) => shell.openExternal(target),
                log: (message) => console.warn(message)
              })
          })
      ]
    })
    // Only the shell shows History, so only the shell is told that the list changed.
    history.subscribe((change) => {
      const win = shellWindow.current()
      if (win !== null && !win.isDestroyed()) sendEvent(win.webContents, 'history:changed', change)
    })

    const shortcuts = createShortcutManager({
      globalShortcut,
      readPrintScreenSetting: () => readSnippingKeySetting(),
      onTrigger: () => {
        void capture.start()
      }
    })
    registerShortcutIpc({
      manager: {
        ...shortcuts,
        // Every apply from the shell also refreshes the tray, so its tooltip never outlives the status.
        apply: async (prefs) => {
          const status = await shortcuts.apply(prefs)
          tray?.setToolTip(trayTooltipFor(status))
          return status
        }
      },
      settings
    })
    // Before the shell opens, so the shell's first status read is real.
    await shortcuts.apply({ printScreen: settings.get().printScreenShortcut })
    app.on('will-quit', () => shortcuts.dispose())
    app.on('will-quit', () => {
      claims.cancel()
      ocr.dispose()
    })
    app.on('will-quit', () => checks.stop())
    app.on('will-quit', () => urlClaims.cancel())

    tray = createAppTray({
      status: shortcuts.getStatus(),
      onOpen: () => {
        shellWindow.show()
      },
      onQuit: () => app.quit()
    })

    if (smoke) {
      installSmokeHooks(globalThis as unknown as Record<string, unknown>, {
        startCapture: () => capture.start(),
        captures: smoke.captures
      })
    }
    if (claimSmoke) {
      installClaimSmokeHooks(globalThis as unknown as Record<string, unknown>, {
        recognize: (png, width, height) => readClaimText(ocr, { png, width, height }),
        confirmed: claimSmoke.confirmed
      })
    }

    // Only now: a second launch during the startup apply would open the shell
    // before its first status read is real, and the panel never re-reads. The
    // shell opens just below anyway, so an earlier launch loses nothing.
    app.on('second-instance', () => shellWindow.show())

    shellWindow.show()
  })

  keepRunningWithoutWindows(app)
}

if (isSupportedPlatform()) {
  start()
} else {
  console.error(COPY.app.windowsOnly)
  app.exit(1)
}
