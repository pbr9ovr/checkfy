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
  claim: {
    title: 'Review the claim',
    intro:
      'Check the text read from your screenshot and edit it if needed. Nothing leaves this computer until you select Check claim.',
    reading: 'Reading text from your screenshot…',
    imageAlt: 'Your captured region',
    textLabel: 'Claim text',
    noText: 'No text was found in the region. Type the claim you want to check.',
    unreadable: 'The text could not be read. Type the claim you want to check.',
    truncated: 'The text was shortened to {max} characters.',
    confirm: 'Check claim',
    cancel: 'Cancel',
    emptyError: 'Type the claim text before you check it.',
    tooLongError: 'The claim is longer than {max} characters. Shorten it to check it.',
    expired: 'This capture is no longer open. Press Ctrl+Shift+F9 to capture again.',
    stubTitle: 'Claim confirmed',
    stubDetail: 'Checking is not connected yet, so nothing was sent.'
  },
  check: {
    status: {
      notConfigured: 'Checking is not set up on this computer, so nothing was sent.',
      claudeCliSetup:
        'CHECKFY uses the Claude command-line app, and it is not ready. Open a terminal, run claude once and sign in, then check the claim again. Nothing was rated.',
      claudeCliSearchUnavailable:
        'Web search is not available on this Claude account. Open a terminal, run claude once and sign in with an account that has web search. Nothing was rated.',
      rateLimited:
        'The usage limit of the search or analysis service is reached for now. Wait a while, then check the claim again. Nothing was rated.',
      offline: 'This computer is offline, so nothing was checked.',
      timeout: 'The check took too long and was stopped. Nothing was rated.',
      searchFailed:
        'The search service returned an error or could not be reached. Nothing was rated.',
      modelFailed:
        'The analysis service returned an error or could not be reached. Nothing was rated.',
      noResults: 'The search found no sources for this claim, so there is no rating.',
      notEnoughEvidence: 'Too few sources speak to this claim to give a rating.',
      cancelled: 'A newer check replaced this one.',
      cancelledByUser: 'You cancelled the check. Nothing was rated.',
      error: 'Something went wrong during the check. Nothing was rated.'
    },
    countsSummary: 'Supporting sources: {supporting}. Contradicting sources: {contradicting}.',
    progress: {
      searching: 'Searching the web for sources…',
      assessing: 'Assessing what the sources say…',
      cancel: 'Cancel',
      cancelling: 'Cancelling…'
    }
  },
  category: {
    label: {
      'strongly-supported': 'Strongly supported',
      'leans-toward': 'Leans toward',
      'mixed-evidence': 'Mixed evidence',
      'leans-against': 'Leans against',
      'strongly-contradicted': 'Strongly contradicted',
      'not-enough-evidence': 'Not enough evidence'
    },
    glyph: {
      'strongly-supported': '++',
      'leans-toward': '+',
      'mixed-evidence': '~',
      'leans-against': '-',
      'strongly-contradicted': '--',
      'not-enough-evidence': ''
    },
    caption: 'Evidence support, not probability of truth'
  },
  result: {
    counts: '++{supporting} supporting · --{contradicting} contradicting',
    legend:
      '++ counts the sources that support the claim. -- counts the sources that contradict it.',
    checkingTitle: 'Checking the evidence…',
    checkingDetail: 'Searching the web and comparing the sources with your claim.',
    progressLabel: 'Check in progress',
    failedTitle: 'The check could not finish',
    readyTitle: 'Result ready',
    openAnalysis: 'Open full analysis',
    close: 'Close',
    analysisTitle: 'Full analysis',
    claimHeading: 'Claim checked',
    summaryHeading: 'In short',
    reasoningHeading: 'How the sources relate to the claim',
    noReasoning: 'No detailed reasoning was returned for this check.',
    supportingHeading: '++ Supporting sources ({count})',
    contradictingHeading: '-- Contradicting sources ({count})',
    noSupporting: 'No supporting sources were found.',
    noContradicting: 'No contradicting sources were found.',
    opensInBrowser: 'Opens in your browser',
    linkFailed: 'The link could not be opened.',
    noResult: 'There is no result to show. Press Ctrl+Shift+F9 to check a claim.'
  },
  popup: {
    closeGlyph: '×',
    closeLabel: 'Close',
    openAnalysis: 'Full analysis',
    dismiss: 'Dismiss',
    supportingOne: '++ Supporting: {count} source',
    supportingMany: '++ Supporting: {count} sources',
    contradictingOne: '-- Contradicting: {count} source',
    contradictingMany: '-- Contradicting: {count} sources'
  },
  models: {
    title: 'AI model',
    intro: 'The model reads the sources found for a confirmed claim and explains what they say.',
    defaultLabel: 'CHECKFY Default (free)',
    defaultNote: 'Free. Uses the search and AI services CHECKFY is set up with.',
    paidLabel: 'Paid provider',
    paidNote: 'Planned for a later version. Not available yet.',
    byoLabel: 'Your own AI API credentials',
    byoNote: 'Planned for a later version. CHECKFY does not ask for or store keys.',
    unavailableTag: 'Not available',
    saving: 'Saving…',
    loadFailed: 'The model options could not be loaded.',
    refused: 'This option is not available yet.'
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
