import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  nativeTheme,
  net,
  Notification,
  session,
  shell,
  type Tray
} from 'electron'
import { dirname } from 'node:path'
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
import { createClaimFlow, type ClaimConfirmedHandler } from './claim/claim-flow'
import { createClaimSmokeRecorder, installClaimSmokeHooks } from './claim/claim-smoke-hooks'
import { cursorWorkArea, disableSpellChecker, openClaimReviewWindow } from './claim/claim-window'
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
import { createResultPresenter } from './result/result-presenter'
import {
  createSmokeLinkRecorder,
  createSmokeToastFactory,
  installResultSmokeHooks
} from './result/result-smoke'
import { createStatusWindow } from './result/status-window'
import { createToastPresenter } from './result/toast'
import { readSnippingKeySetting } from './shortcuts/print-screen-setting'
import { createShortcutManager } from './shortcuts/shortcut-manager'
import { registerShortcutIpc } from './shortcuts/shortcut-ipc'
import { showShellWindow } from './shell-window'
import { createSmokeRecorder, installSmokeHooks, smokeHooksEnabled } from './smoke-hooks'
import { applyUserDataOverride } from './user-data'

// Held at module level so the tray icon is not garbage-collected.
let tray: Tray | null = null

function start(): void {
  // Windows shows a toast only for an app with an AppUserModelID, so it is set before anything else.
  app.setAppUserModelId(APP_ID)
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

    // Nothing here calls a provider: the first network call happens after a Confirm. A smoke run reads no
    // `.env` and uses fixed fake adapters, so it cannot reach a real provider.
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

    // The result display: the latest result lives in memory, and the toast, the status window and the
    // analysis window follow the check events. A smoke run swaps the real toast and link opener for
    // recorders, so no toast appears and no browser opens.
    const latest = createLatestResult()
    const smokeToasts = smoke ? createSmokeToastFactory() : null
    const smokeLinks = smoke ? createSmokeLinkRecorder() : null
    const toasts = createToastPresenter({
      isSupported: () => smokeToasts !== null || Notification.isSupported(),
      create: smokeToasts ? smokeToasts.create : (options) => new Notification(options),
      log: (message) => console.warn(message)
    })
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
    const presenter = createResultPresenter({ latest, toasts, status, analysis })
    // Before any check can run: a check starts only after a Confirm, so the first event is never missed.
    checks.subscribe(presenter.handle)
    if (smokeToasts && smokeLinks) {
      installResultSmokeHooks(globalThis as unknown as Record<string, unknown>, {
        toasts: smokeToasts.records,
        clickToast: smokeToasts.clickLatest,
        openedLinks: smokeLinks.opened
      })
    }
    // Also before the windows close: `will-quit` comes after them, and a check that finishes in between
    // would open a status window that the quit then waits for. `dispose` is safe to call twice.
    app.on('before-quit', () => presenter.dispose())
    app.on('will-quit', () => presenter.dispose())

    // The hand-off: a confirmed claim starts one check, and its result goes to the app windows.
    const onClaimConfirmed: ClaimConfirmedHandler = async (claim) => {
      await checks.run(claim)
    }
    const claims = createClaimFlow({
      readClaimText: (image) => readClaimText(ocr, image),
      openReviewWindow: (reviewSession) =>
        openClaimReviewWindow(reviewSession, { workArea: cursorWorkArea() }),
      onClaimConfirmed: claimSmoke ? claimSmoke.wrap(onClaimConfirmed) : onClaimConfirmed
    })

    // The hand-off: a captured region opens the claim review.
    const onRegionCaptured: RegionCapturedHandler = claims.handleCapture

    const capture = createCaptureController({
      captureFrames: () => captureDisplayFrames(electronCaptureDeps()),
      openOverlay: openOverlayWindow,
      onRegionCaptured: smoke ? smoke.wrap(onRegionCaptured) : onRegionCaptured,
      showCaptureError: messages.showCaptureError,
      watchDisplays: watchDisplayChanges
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

    tray = createAppTray({
      status: shortcuts.getStatus(),
      onOpen: () => {
        showShellWindow()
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
    app.on('second-instance', () => showShellWindow())

    showShellWindow()
  })

  keepRunningWithoutWindows(app)
}

if (isSupportedPlatform()) {
  start()
} else {
  console.error(COPY.app.windowsOnly)
  app.exit(1)
}
