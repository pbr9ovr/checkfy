export const COPY = {
  app: {
    name: 'CHECKFY',
    windowsOnly: 'CHECKFY runs on Windows only.'
  },
  shell: {
    tagline: 'Evidence support for claims you capture on screen.',
    version: 'Version {version}'
  },
  nav: {
    label: 'CHECKFY sections',
    labels: {
      home: 'Home',
      'check-text': 'Check Text',
      'check-url': 'Check URL',
      screenshot: 'Screenshot',
      history: 'History',
      settings: 'Settings',
      help: 'Help & Support',
      about: 'About'
    },
    hints: {
      'check-text': 'Type or paste a claim.',
      'check-url': 'Paste a link to a web page.',
      screenshot: 'Drag over text on your screen.'
    }
  },
  home: {
    explanation:
      'Check a claim you see on screen, or type or paste one. CHECKFY searches the web, and its AI model sorts the sources found into ones that support or contradict the claim. You get a label such as Leans toward or Mixed evidence, never a score.',
    shortcutHint: 'Press Ctrl+Shift+F9 to check a claim on screen.',
    shortcutInactive:
      'Ctrl+Shift+F9 is not active right now, so it cannot start a check. Open Settings to see why, or use Screenshot.',
    openSettings: 'Open Settings',
    startTitle: 'Start a check'
  },
  about: {
    description:
      'CHECKFY shows how the evidence on the web leans on a claim you see on screen or type in. It runs on Windows.',
    privacy:
      'Screenshots and claim text stay on this computer until you confirm a claim. Only the confirmed claim text is sent, to the Claude command-line app, for the web search and the analysis. Check URL opens the page you paste from this computer, without cookies or sign-in details, only to read its headline.'
  },
  checkText: {
    intro:
      'Type or paste one claim. You review it in the next step, and nothing is sent until you select Check claim there.',
    label: 'Claim',
    review: 'Review claim',
    opening: 'Opening the review…',
    opened: 'The claim is open for review in its own window.',
    failed: 'The review could not be opened. Try again.',
    limitNote: 'A claim can have up to {max} characters.'
  },
  url: {
    intro:
      'Paste the address of a web page. CHECKFY opens the page on this computer and takes its title or main headline as the claim. You can edit it in the next step, and nothing from the page is sent for checking until you select Check claim there.',
    label: 'Web address',
    placeholder: 'https://',
    note: 'CHECKFY opens public web pages only, never addresses on this computer or your local network. It sends no cookies and no sign-in details.',
    submit: 'Get headline',
    fetching: 'Opening the page…',
    opened:
      'The headline is open for review in its own window. Edit it there if needed, then select Check claim.',
    headlineLabel: 'Headline found',
    cutNote: 'The headline was shortened to {max} characters.',
    failed: 'The page could not be opened. Try again.',
    errors: {
      'invalid-url':
        'This is not a full web address. Paste one that starts with http:// or https://.',
      'not-http': 'CHECKFY opens only web addresses that start with http:// or https://.',
      'has-credentials':
        'This web address holds a user name or password, which CHECKFY never sends. Remove them and try again.',
      'blocked-address':
        'CHECKFY opens only public web pages. This address leads to this computer or a private network, so it was not opened.',
      'not-found': 'No website was found at this address. Check the address and try again.',
      network: 'The page could not be reached. Check your internet connection and try again.',
      insecure:
        'The secure connection to this page could not be verified, so CHECKFY did not read it.',
      timeout: 'The page took too long to answer, so CHECKFY stopped. Try again later.',
      'too-large': 'The page is too large for CHECKFY to read.',
      'too-many-redirects':
        'The page sent CHECKFY on to other addresses too many times, so it stopped.',
      'http-error': 'The website answered with an error instead of the page.',
      'not-a-page': 'This address does not lead to a web page that CHECKFY can read.',
      'no-headline':
        'No title or headline was found on this page. Copy the claim from the page and use Check Text instead.',
      'review-failed': 'The review could not be opened. Try again.',
      cancelled: 'A newer request replaced this one.',
      failed: 'The page could not be read. Try again.'
    }
  },
  screenshot: {
    intro:
      'Select Start screenshot, then drag over the text you want to check. CHECKFY hides this window while you select, and the screenshot stays on this computer.',
    start: 'Start screenshot',
    starting: 'Starting…',
    failed: 'The screenshot could not start. Try again.',
    shortcutTip: 'In any app, Ctrl+Shift+F9 does the same.'
  },
  settings: {
    reviewTitle: 'Screenshot review',
    reviewToggle: 'Review capture before sending',
    reviewNote:
      'When on, the review step shows your screenshot next to the text read from it. When off, it shows the text only. Either way, you confirm the claim text before anything is sent.',
    saving: 'Saving…',
    saveFailed: 'The setting could not be saved. Try again.',
    loadFailed: 'The settings could not be loaded.'
  },
  history: {
    settingsTitle: 'History',
    toggle: 'Save checks in History',
    settingsNote:
      "History is saved on this computer, in CHECKFY's own folder, and CHECKFY never uploads or syncs it. It holds each claim, its label, the explanation, the sources with their links and, for a screenshot check, the screenshot. When this is off, new checks are not saved, and saved checks stay until you delete them.",
    clearAll: 'Clear all',
    clearQuestion: 'Delete every saved check and screenshot? This cannot be undone.',
    clearConfirm: 'Delete all',
    clearCancel: 'Cancel',
    cleared: 'History is empty.',
    clearFailed: 'History could not be cleared. Try again.',
    intro:
      'Your past checks, newest first. Open one to see its full analysis again, or check its claim again.',
    listLabel: 'Saved checks',
    loading: 'Loading History…',
    unreadable: 'History could not be read. Try again later.',
    retry: 'Try again',
    empty: 'No saved checks yet.',
    offNote:
      'History is off, so new checks are not saved. Saved checks stay until you delete them.',
    recovered:
      'Part of History could not be read. CHECKFY set the damaged file aside and kept every check it could read.',
    saveFailed:
      'CHECKFY could not save your last check to History. Check that the disk has free space. The result was still shown.',
    sources: { screenshot: 'Screenshot', text: 'Text', url: 'URL' },
    recheck: 'Re-check',
    delete: 'Delete',
    more: 'Show more',
    back: 'Back to History',
    entryTitle: 'Saved check',
    entryMeta: 'Saved {date}. Source: {source}.',
    opening: 'Opening the saved check…',
    imageAlt: 'The screenshot the claim was read from',
    imageMissing: 'The screenshot of this check is not available.',
    notFound: 'This saved check could not be found. It may have been deleted.',
    damaged:
      'This saved check could not be read, so CHECKFY removed it from History and set its file aside.',
    recheckOpened:
      'The claim is open for review in its own window. Nothing is sent until you select Check claim there.',
    recheckFailed: 'The review could not be opened. Try again.',
    deleted: 'The check was deleted.',
    deleteFailed: 'The check could not be deleted. Try again.'
  },
  scoring: {
    title: 'How CHECKFY scores a claim',
    intro:
      'CHECKFY searches the web for the claim you confirm. The AI model then reads the sources found and sorts them into ones that support the claim and ones that contradict it. The label says how that evidence leans. It describes the sources, not the claim itself, and CHECKFY shows a label, never a score.',
    categories: {
      'strongly-supported':
        'The sources found clearly support the claim, with little or nothing against it.',
      'leans-toward': 'More of the evidence found supports the claim than contradicts it.',
      'mixed-evidence': 'The evidence found is split, or points both ways.',
      'leans-against': 'More of the evidence found contradicts the claim than supports it.',
      'strongly-contradicted':
        'The sources found clearly contradict the claim, with little or nothing for it.',
      'not-enough-evidence':
        'Too few sources speak to the claim to say how the evidence leans. CHECKFY never picks a category for it.'
    }
  },
  help: {
    measuresTitle: 'What CHECKFY measures',
    measures:
      'CHECKFY shows how the evidence it finds on the web leans on a claim. It looks at the sources, not at the claim, so a label sums up what was found and nothing more.',
    labelsTitle: 'How to read the labels',
    startTitle: 'Starting a check',
    start:
      'Press Ctrl+Shift+F9 in any app and drag over the text you want to check. You can also open Screenshot to do the same from here, type or paste a claim in Check Text, or paste the address of a web page in Check URL to check its headline.',
    review:
      'Every check stops at a review step. You can edit the claim there, and no claim text is sent until you select Check claim.',
    setupTitle: 'Setting up',
    setup:
      'CHECKFY runs the web search and the analysis on the Claude command-line app on this computer, so it needs no key. Open a terminal, run claude once and sign in.',
    limitsTitle: 'Limits',
    limits: {
      search:
        'CHECKFY only sees what the web search returns. Very new or local topics may have few sources.',
      model:
        'The AI model can misread a source. Open the full analysis and read the sources yourself before you rely on a label.',
      ocr: 'Text read from a screenshot can contain mistakes. Check it in the review step.',
      url: 'Check URL reads only the title or main headline of a public web page. A page behind a sign-in, or one built entirely by scripts, may show no headline.',
      connection: 'A check needs an internet connection and a signed-in Claude command-line app.'
    },
    troubleTitle: 'If a check does not finish',
    trouble:
      'CHECKFY then says why and shows no label. Check that you are online and that the Claude command-line app is signed in, then check the claim again.'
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
    failedDetail:
      'CHECKFY could not capture the screen. Press Ctrl+Shift+F9 or use Screenshot in CHECKFY to try again.'
  },
  claim: {
    title: 'Review the claim',
    intro:
      'Check the claim text and edit it if needed. The claim text is not sent anywhere until you select Check claim.',
    reading: 'Reading the claim text…',
    imageAlt: 'Your captured region',
    textLabel: 'Claim text',
    noText: 'No text was found in the region. Type the claim you want to check.',
    previewOff:
      'The screenshot is not shown here because Review capture before sending is off in Settings.',
    unreadable: 'The text could not be read. Type the claim you want to check.',
    truncated: 'The text was shortened to {max} characters.',
    confirm: 'Check claim',
    cancel: 'Cancel',
    emptyError: 'Type the claim text before you check it.',
    tooLongError: 'The claim is longer than {max} characters. Shorten it to check it.',
    expired:
      'This review is no longer open. Start a new check from CHECKFY or press Ctrl+Shift+F9.',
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
    defaultNote:
      'Free, with no key. Uses the Claude command-line app signed in on this computer for the web search and the analysis.',
    paidLabel: 'Paid provider',
    paidNote: 'Planned for a later version. Not available yet.',
    byoLabel: 'Your own AI API credentials',
    byoNote: 'Planned for a later version. CHECKFY does not ask for or store keys.',
    unavailableTag: 'Not available',
    subscriptionNote: 'Paid chat subscriptions do not automatically include API access.',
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
