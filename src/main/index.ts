import { app, dialog, globalShortcut, nativeTheme, session, type Tray } from 'electron'
import { dirname } from 'node:path'
import { COPY } from '../shared/copy'
import { registerAppIpc } from './app-info'
import { createCaptureMessages } from './capture/acknowledge'
import { createCaptureController, type RegionCapturedHandler } from './capture/capture-controller'
import { captureDisplayFrames, electronCaptureDeps, watchDisplayChanges } from './capture/frames'
import { openOverlayWindow } from './capture/overlay-window'
import { createClaimFlow, type ClaimConfirmedHandler } from './claim/claim-flow'
import { createClaimSmokeRecorder, installClaimSmokeHooks } from './claim/claim-smoke-hooks'
import { createClaimStub } from './claim/claim-stub'
import { cursorWorkArea, disableSpellChecker, openClaimReviewWindow } from './claim/claim-window'
import { createAppTray, keepRunningWithoutWindows, trayTooltipFor } from './lifecycle'
import { readClaimText } from './ocr/ocr-engine'
import { createOcrPreprocessor, electronImageFactory } from './ocr/prepare-image'
import { createTesseractOcrEngine, resolveTesseractPaths } from './ocr/tesseract-engine'
import { isSupportedPlatform } from './platform'
import { getRendererTarget, isAppUrl } from './renderer-target'
import { applyNavigationGuards, hardenSession } from './security'
import { createSettingsStore, settingsFilePath } from './settings-store'
import { readSnippingKeySetting } from './shortcuts/print-screen-setting'
import { createShortcutManager } from './shortcuts/shortcut-manager'
import { registerShortcutIpc } from './shortcuts/shortcut-ipc'
import { showShellWindow } from './shell-window'
import { createSmokeRecorder, installSmokeHooks, smokeHooksEnabled } from './smoke-hooks'
import { applyUserDataOverride } from './user-data'

// Held at module level so the tray icon is not garbage-collected.
let tray: Tray | null = null

function start(): void {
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
    const claimStub = createClaimStub((options) => dialog.showMessageBox(options))
    // The hand-off: the later search-and-model plan swaps this one line for its own handler.
    const onClaimConfirmed: ClaimConfirmedHandler = claimStub
    const claimSmoke = smoke ? createClaimSmokeRecorder() : null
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
