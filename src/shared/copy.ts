export const COPY = {
  app: {
    name: 'CHECKFY',
    windowsOnly: 'CHECKFY runs on Windows only.'
  },
  shell: {
    tagline: 'Evidence support for claims you capture on screen.',
    version: 'Version {version}'
  },
  shortcuts: {
    title: 'Capture shortcut',
    howTo:
      'Press Ctrl+Shift+F9, then drag over the text you want to check. The screenshot stays on this computer.',
    primaryLabel: 'Ctrl+Shift+F9',
    printScreenLabel: 'Print Screen',
    printScreenToggle: 'Also use Print Screen',
    stateActive: 'Ready',
    stateOff: 'Off',
    failedInUse:
      '{shortcut} is not active. Windows refused to register it; another app may already use this key.',
    failedWindowsSetting:
      'Print Screen is not active. Windows opens its own screen capture with this key. Turn off "Use the Print screen key to open screen capture" in Windows Settings > Accessibility > Keyboard, then select Try again.',
    failedError: '{shortcut} is not active. Registering it failed.',
    retry: 'Try again',
    applying: 'Applying…'
  },
  capture: {
    overlayLabel: 'Select a screen region',
    overlayHint: 'Drag over the text to check. Press Esc to cancel.',
    ackTitle: 'Region captured',
    ackDetail: 'Captured {width} × {height} px. The image stays on this computer.',
    ok: 'OK',
    failedTitle: 'Screen capture failed',
    failedDetail: 'CHECKFY could not capture the screen. Press the shortcut to try again.'
  },
  tray: {
    tooltip: 'CHECKFY: press Ctrl+Shift+F9 to capture a region',
    tooltipInactive: 'CHECKFY: Ctrl+Shift+F9 is not active. Open CHECKFY to see why.',
    open: 'Open CHECKFY',
    quit: 'Quit CHECKFY'
  }
} as const

export function fillCopy(
  template: string,
  values: Readonly<Record<string, string | number>>
): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    if (!Object.hasOwn(values, name)) {
      throw new Error(`fillCopy: no value for {${name}}`)
    }
    return String(values[name])
  })
}
