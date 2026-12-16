import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from './category'
import { CLAIM_SOURCES } from './claim'
import { COPY, fillCopy } from './copy'
import { NAV_IDS } from './nav'
import { collectCopyStrings } from '../../scripts/checks/wording-rules'
import { SHORTCUT_ACCELERATORS } from './shortcuts'
import { URL_CLAIM_FAILURES } from './url-claim'

describe('fillCopy', () => {
  it('replaces every placeholder', () => {
    expect(fillCopy('Version {version}', { version: '1.2.3' })).toBe('Version 1.2.3')
    expect(fillCopy('{v} and {v}', { v: 'x' })).toBe('x and x')
  })

  it('replaces numeric values', () => {
    expect(fillCopy('Step {n}', { n: 2 })).toBe('Step 2')
  })

  it('throws on a missing value', () => {
    expect(() => fillCopy('Version {version}', {})).toThrow('fillCopy: no value for {version}')
  })

  it('ignores extra values', () => {
    expect(fillCopy('Version {version}', { version: '1.2.3', extra: 'unused' })).toBe(
      'Version 1.2.3'
    )
  })
})

describe('COPY', () => {
  it('app name is CHECKIFY', () => {
    expect(COPY.app.name).toBe('CHECKIFY')
  })

  it('has the shortcuts, capture and tray sections with their key names', () => {
    expect(Object.keys(COPY.shortcuts).sort()).toEqual(
      [
        'applying',
        'failedError',
        'failedInUse',
        'failedWindowsSetting',
        'howTo',
        'primaryLabel',
        'printScreenLabel',
        'printScreenToggle',
        'retry',
        'stateActive',
        'stateOff',
        'title'
      ].sort()
    )
    expect(Object.keys(COPY.capture).sort()).toEqual(
      [
        'ackDetail',
        'ackTitle',
        'failedDetail',
        'failedTitle',
        'ok',
        'overlayHint',
        'overlayLabel'
      ].sort()
    )
    expect(Object.keys(COPY.tray).sort()).toEqual(['open', 'quit', 'tooltip', 'tooltipInactive'])
  })

  it('has the claim section with its key names and the {max} placeholders', () => {
    expect(Object.keys(COPY.claim).sort()).toEqual(
      [
        'cancel',
        'confirm',
        'emptyError',
        'expired',
        'imageAlt',
        'intro',
        'noText',
        'previewOff',
        'reading',
        'stubDetail',
        'stubTitle',
        'textLabel',
        'title',
        'tooLongError',
        'truncated',
        'unreadable'
      ].sort()
    )
    expect(COPY.claim.truncated).toContain('{max}')
    expect(COPY.claim.tooLongError).toContain('{max}')
  })

  it('the review intro, reading and expired texts fit a claim from any source', () => {
    for (const text of [COPY.claim.intro, COPY.claim.reading, COPY.claim.expired]) {
      expect(text).not.toMatch(/screenshot|capture/i)
    }
    expect(COPY.claim.expired).toContain('Ctrl+Shift+F9')
    expect(COPY.capture.failedDetail).toContain('Screenshot in CHECKIFY')
  })

  it('has the check section with its key names and the counts placeholders', () => {
    expect(Object.keys(COPY.check).sort()).toEqual(['countsSummary', 'progress', 'status'])
    expect(Object.keys(COPY.check.status).sort()).toEqual(
      [
        'cancelled',
        'cancelledByUser',
        'claudeCliSearchUnavailable',
        'claudeCliSetup',
        'error',
        'modelFailed',
        'noResults',
        'notConfigured',
        'notEnoughEvidence',
        'offline',
        'rateLimited',
        'searchFailed',
        'timeout'
      ].sort()
    )
    expect(COPY.check.countsSummary).toContain('{supporting}')
    expect(COPY.check.countsSummary).toContain('{contradicting}')
  })

  it('has the check progress section with its key names, each a non-empty string', () => {
    expect(Object.keys(COPY.check.progress).sort()).toEqual([
      'assessing',
      'cancel',
      'cancelling',
      'searching'
    ])
    for (const [name, text] of Object.entries(COPY.check.progress)) {
      expect(typeof text, name).toBe('string')
      expect(text.length, name).toBeGreaterThanOrEqual(1)
    }
  })

  it('every COPY.check.status string is 1 to 160 characters (the status window limit)', () => {
    for (const [name, text] of Object.entries(COPY.check.status)) {
      expect(text.length, name).toBeGreaterThanOrEqual(1)
      expect(text.length, name).toBeLessThanOrEqual(160)
    }
  })

  it("claudeCliSetup and claudeCliSearchUnavailable name `claude` before 'Nothing was rated.'", () => {
    for (const text of [COPY.check.status.claudeCliSetup, COPY.check.status.claudeCliSearchUnavailable]) {
      expect(text.indexOf('claude')).toBeGreaterThanOrEqual(0)
      expect(text.indexOf('claude')).toBeLessThan(text.indexOf('Nothing was rated.'))
    }
  })

  it('tells the user how to set up the Claude command-line app, within a result explanation', () => {
    const text = COPY.check.status.claudeCliSetup
    expect(text).toContain('claude')
    expect(text).toContain('sign in')
    expect(text.length).toBeGreaterThanOrEqual(1)
    expect(text.length).toBeLessThanOrEqual(240)
    expect(text).not.toContain('[r')
    expect(text).not.toContain('http')
  })

  it('has the result section with its key names and placeholders', () => {
    expect(Object.keys(COPY.result).sort()).toEqual(
      [
        'analysisTitle',
        'checkingDetail',
        'checkingTitle',
        'claimHeading',
        'close',
        'contradictingHeading',
        'counts',
        'failedTitle',
        'legend',
        'linkFailed',
        'noContradicting',
        'noReasoning',
        'noResult',
        'noSupporting',
        'openAnalysis',
        'opensInBrowser',
        'progressLabel',
        'reasoningHeading',
        'readyTitle',
        'summaryHeading',
        'supportingHeading'
      ].sort()
    )
    expect(COPY.result.counts).toContain('{supporting}')
    expect(COPY.result.counts).toContain('{contradicting}')
    expect(COPY.result.supportingHeading).toContain('{count}')
    expect(COPY.result.contradictingHeading).toContain('{count}')
  })

  it('category labels, glyphs and caption are exact', () => {
    expect(COPY.category.label).toEqual({
      'strongly-supported': 'Strongly supported',
      'leans-toward': 'Leans toward',
      'mixed-evidence': 'Mixed evidence',
      'leans-against': 'Leans against',
      'strongly-contradicted': 'Strongly contradicted',
      'not-enough-evidence': 'Not enough evidence'
    })
    expect(COPY.category.glyph).toEqual({
      'strongly-supported': '++',
      'leans-toward': '+',
      'mixed-evidence': '~',
      'leans-against': '-',
      'strongly-contradicted': '--',
      'not-enough-evidence': ''
    })
    expect(COPY.category.caption).toBe('Evidence support, not probability of truth')
    expect(Object.keys(COPY.category).sort()).toEqual(['caption', 'glyph', 'label'])
  })

  it('category label and glyph keys are exactly EVIDENCE_CATEGORIES', () => {
    expect(Object.keys(COPY.category.label)).toEqual([...EVIDENCE_CATEGORIES])
    expect(Object.keys(COPY.category.glyph)).toEqual([...EVIDENCE_CATEGORIES])
  })

  it('popup keys are pinned and the count templates hold {count}', () => {
    expect(COPY.popup).toEqual({
      closeGlyph: '×',
      closeLabel: 'Close',
      openAnalysis: 'Full analysis',
      dismiss: 'Dismiss',
      supportingOne: '++ Supporting: {count} source',
      supportingMany: '++ Supporting: {count} sources',
      contradictingOne: '-- Contradicting: {count} source',
      contradictingMany: '-- Contradicting: {count} sources'
    })
    for (const template of [
      COPY.popup.supportingOne,
      COPY.popup.supportingMany,
      COPY.popup.contradictingOne,
      COPY.popup.contradictingMany
    ]) {
      expect(template).toContain('{count}')
    }
  })

  it('no toast copy is left', () => {
    expect(COPY.result).not.toHaveProperty('toastTitle')
  })

  it('no COPY string shows a rating number or N/A', () => {
    const ratingNumber = /\/\s*10\b|\bout of 10\b|\b0\s*(?:to|-|–)\s*10\b|\bN\/A\b/
    const shown = collectCopyStrings(COPY).filter(({ text }) => ratingNumber.test(text))
    expect(shown.map(({ path, text }) => path + ': ' + text)).toEqual([])
  })

  it('has the models section with its key names', () => {
    expect(Object.keys(COPY.models).sort()).toEqual(
      [
        'byoLabel',
        'byoNote',
        'defaultLabel',
        'defaultNote',
        'intro',
        'loadFailed',
        'paidLabel',
        'paidNote',
        'refused',
        'saving',
        'subscriptionNote',
        'title',
        'unavailableTag'
      ].sort()
    )
  })

  it('models.subscriptionNote is exact', () => {
    expect(COPY.models.subscriptionNote).toBe(
      'Paid chat subscriptions do not automatically include API access.'
    )
    expect(COPY.models.defaultNote).toBe(
      'Free, with no key. Uses the Claude command-line app signed in on this computer for the web search and the analysis.'
    )
    // The other two options keep saying that they are planned for later and not available.
    expect(COPY.models.paidNote).toContain('Planned for a later version')
    expect(COPY.models.byoNote).toContain('Planned for a later version')
    expect(COPY.models.unavailableTag).toBe('Not available')
  })

  it('settings, scoring and help keys are pinned', () => {
    expect(COPY.settings).toEqual({
      reviewTitle: 'Screenshot review',
      reviewToggle: 'Review capture before sending',
      reviewNote:
        'When on, the review step shows your screenshot next to the text read from it. When off, it shows the text only. Either way, you confirm the claim text before anything is sent.',
      saving: 'Saving…',
      saveFailed: 'The setting could not be saved. Try again.',
      loadFailed: 'The settings could not be loaded.'
    })
    expect(COPY.scoring).toEqual({
      title: 'How CHECKIFY scores a claim',
      intro:
        'CHECKIFY searches the web for the claim you confirm. The AI model then reads the sources found and sorts them into ones that support the claim and ones that contradict it. The label says how that evidence leans. It describes the sources, not the claim itself, and CHECKIFY shows a label, never a score.',
      categories: {
        'strongly-supported':
          'The sources found clearly support the claim, with little or nothing against it.',
        'leans-toward': 'More of the evidence found supports the claim than contradicts it.',
        'mixed-evidence': 'The evidence found is split, or points both ways.',
        'leans-against': 'More of the evidence found contradicts the claim than supports it.',
        'strongly-contradicted':
          'The sources found clearly contradict the claim, with little or nothing for it.',
        'not-enough-evidence':
          'Too few sources speak to the claim to say how the evidence leans. CHECKIFY never picks a category for it.'
      }
    })
    expect(COPY.help).toEqual({
      measuresTitle: 'What CHECKIFY measures',
      measures:
        'CHECKIFY shows how the evidence it finds on the web leans on a claim. It looks at the sources, not at the claim, so a label sums up what was found and nothing more.',
      labelsTitle: 'How to read the labels',
      startTitle: 'Starting a check',
      start:
        'Press Ctrl+Shift+F9 in any app and drag over the text you want to check. You can also open Screenshot to do the same from here, type or paste a claim in Check Text, or paste the address of a web page in Check URL to check its headline.',
      review:
        'Every check stops at a review step. You can edit the claim there, and no claim text is sent until you select Check claim.',
      setupTitle: 'Setting up',
      setup:
        'CHECKIFY runs the web search and the analysis on the Claude command-line app on this computer, so it needs no key. Open a terminal, run claude once and sign in.',
      limitsTitle: 'Limits',
      limits: {
        search:
          'CHECKIFY only sees what the web search returns. Very new or local topics may have few sources.',
        model:
          'The AI model can misread a source. Open the full analysis and read the sources yourself before you rely on a label.',
        ocr: 'Text read from a screenshot can contain mistakes. Check it in the review step.',
        url: 'Check URL reads only the title or main headline of a public web page. A page behind a sign-in, or one built entirely by scripts, may show no headline.',
        connection: 'A check needs an internet connection and a signed-in Claude command-line app.'
      },
      troubleTitle: 'If a check does not finish',
      trouble:
        'CHECKIFY then says why and shows no label. Check that you are online and that the Claude command-line app is signed in, then check the claim again.'
    })
  })

  it('history keys are pinned', () => {
    expect(Object.keys(COPY.history).sort()).toEqual(
      [
        'back',
        'clearAll',
        'clearCancel',
        'clearConfirm',
        'clearFailed',
        'clearQuestion',
        'cleared',
        'damaged',
        'delete',
        'deleteFailed',
        'deleted',
        'empty',
        'entryMeta',
        'entryTitle',
        'imageAlt',
        'imageMissing',
        'intro',
        'listLabel',
        'loading',
        'more',
        'notFound',
        'offNote',
        'opening',
        'recheck',
        'recheckFailed',
        'recheckOpened',
        'recovered',
        'retry',
        'saveFailed',
        'settingsNote',
        'settingsTitle',
        'sources',
        'toggle',
        'unreadable'
      ].sort()
    )
    expect(COPY.history).toEqual({
      settingsTitle: 'History',
      toggle: 'Save checks in History',
      settingsNote:
        "History is saved on this computer, in CHECKIFY's own folder, and CHECKIFY never uploads or syncs it. It holds each claim, its label, the explanation, the sources with their links and, for a screenshot check, the screenshot. When this is off, new checks are not saved, and saved checks stay until you delete them.",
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
        'Part of History could not be read. CHECKIFY set the damaged file aside and kept every check it could read.',
      saveFailed:
        'CHECKIFY could not save your last check to History. Check that the disk has free space. The result was still shown.',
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
        'This saved check could not be read, so CHECKIFY removed it from History and set its file aside.',
      recheckOpened:
        'The claim is open for review in its own window. Nothing is sent until you select Check claim there.',
      recheckFailed: 'The review could not be opened. Try again.',
      deleted: 'The check was deleted.',
      deleteFailed: 'The check could not be deleted. Try again.'
    })
  })

  it('history.sources keys are exactly CLAIM_SOURCES', () => {
    expect(Object.keys(COPY.history.sources)).toEqual([...CLAIM_SOURCES])
  })

  it('history.entryMeta holds {date} and {source}', () => {
    expect(COPY.history.entryMeta).toContain('{date}')
    expect(COPY.history.entryMeta).toContain('{source}')
    expect(
      fillCopy(COPY.history.entryMeta, { date: 'today', source: COPY.history.sources.url })
    ).toBe('Saved today. Source: URL.')
  })

  it('url keys are pinned, and url.errors keys are exactly URL_CLAIM_FAILURES', () => {
    expect(Object.keys(COPY.url).sort()).toEqual(
      [
        'cutNote',
        'errors',
        'failed',
        'fetching',
        'headlineLabel',
        'intro',
        'label',
        'note',
        'opened',
        'placeholder',
        'submit'
      ].sort()
    )
    expect(COPY.url.intro).toBe(
      'Paste the address of a web page. CHECKIFY opens the page on this computer and takes its title or main headline as the claim. You can edit it in the next step, and nothing from the page is sent for checking until you select Check claim there.'
    )
    expect(COPY.url.label).toBe('Web address')
    expect(COPY.url.placeholder).toBe('https://')
    expect(COPY.url.note).toBe(
      'CHECKIFY opens public web pages only, never addresses on this computer or your local network. It sends no cookies and no sign-in details.'
    )
    expect(COPY.url.submit).toBe('Get headline')
    expect(COPY.url.fetching).toBe('Opening the page…')
    expect(COPY.url.opened).toBe(
      'The headline is open for review in its own window. Edit it there if needed, then select Check claim.'
    )
    expect(COPY.url.headlineLabel).toBe('Headline found')
    expect(COPY.url.cutNote).toBe('The headline was shortened to {max} characters.')
    expect(COPY.url.failed).toBe('The page could not be opened. Try again.')
    expect(COPY.url.errors).toEqual({
      'invalid-url': 'This is not a full web address. Paste one that starts with http:// or https://.',
      'not-http': 'CHECKIFY opens only web addresses that start with http:// or https://.',
      'has-credentials':
        'This web address holds a user name or password, which CHECKIFY never sends. Remove them and try again.',
      'blocked-address':
        'CHECKIFY opens only public web pages. This address leads to this computer or a private network, so it was not opened.',
      'not-found': 'No website was found at this address. Check the address and try again.',
      network: 'The page could not be reached. Check your internet connection and try again.',
      insecure: 'The secure connection to this page could not be verified, so CHECKIFY did not read it.',
      timeout: 'The page took too long to answer, so CHECKIFY stopped. Try again later.',
      'too-large': 'The page is too large for CHECKIFY to read.',
      'too-many-redirects':
        'The page sent CHECKIFY on to other addresses too many times, so it stopped.',
      'http-error': 'The website answered with an error instead of the page.',
      'not-a-page': 'This address does not lead to a web page that CHECKIFY can read.',
      'no-headline':
        'No title or headline was found on this page. Copy the claim from the page and use Check Text instead.',
      'review-failed': 'The review could not be opened. Try again.',
      cancelled: 'A newer request replaced this one.',
      failed: 'The page could not be read. Try again.'
    })
    expect(Object.keys(COPY.url.errors).sort()).toEqual([...URL_CLAIM_FAILURES].sort())
  })

  it('no COPY.url string holds a digit', () => {
    const withDigit = collectCopyStrings({ url: COPY.url })
      .map(({ path, text }) => ({ path, text: text.replaceAll('{max}', '') }))
      .filter(({ text }) => /\d/.test(text))
    expect(withDigit.map(({ path, text }) => path + ': ' + text)).toEqual([])
  })

  it('every COPY.url.errors string is 1 to 160 characters and none names a category label', () => {
    const labels = Object.values(COPY.category.label).map((label) => label.toLowerCase())
    for (const [reason, text] of Object.entries(COPY.url.errors)) {
      expect(text.length, reason).toBeGreaterThanOrEqual(1)
      expect(text.length, reason).toBeLessThanOrEqual(160)
      for (const label of labels) expect(text.toLowerCase(), reason).not.toContain(label)
    }
  })

  it('url.cutNote holds {max}', () => {
    expect(COPY.url.cutNote).toContain('{max}')
  })

  it('help.limits.url and about.privacy tell what Check URL does', () => {
    expect(COPY.help.start).toContain(COPY.nav.labels['check-url'])
    expect(COPY.help.limits.url).toContain(COPY.nav.labels['check-url'])
    expect(COPY.about.privacy).toBe(
      'Screenshots and claim text stay on this computer until you confirm a claim. Only the confirmed claim text is sent, to the Claude command-line app, for the web search and the analysis. Check URL opens the page you paste from this computer, without cookies or sign-in details, only to read its headline.'
    )
  })

  it('the review intro and help.review do not say that nothing leaves the computer before Check claim', () => {
    // Check URL requests the page the user pasted before any Check claim. What stays back until then is
    // the claim text, so that is what these two shared sentences promise.
    expect(COPY.claim.intro).toBe(
      'Check the claim text and edit it if needed. The claim text is not sent anywhere until you select Check claim.'
    )
    expect(COPY.help.review).toBe(
      'Every check stops at a review step. You can edit the claim there, and no claim text is sent until you select Check claim.'
    )
    for (const text of [COPY.claim.intro, COPY.help.review]) {
      expect(text).not.toMatch(/leaves? this computer|nothing is sent/i)
    }
  })

  it('scoring.categories keys are exactly EVIDENCE_CATEGORIES', () => {
    expect(Object.keys(COPY.scoring.categories)).toEqual([...EVIDENCE_CATEGORIES])
  })

  it('help.start names COPY.shortcuts.primaryLabel', () => {
    expect(COPY.help.start).toContain(COPY.shortcuts.primaryLabel)
    expect(COPY.help.review).toContain(COPY.claim.confirm)
    expect(COPY.help.setup).toContain('claude')
  })

  it('no shell page copy holds a digit except the shortcut and {max}', () => {
    const pages = {
      nav: COPY.nav,
      home: COPY.home,
      checkText: COPY.checkText,
      screenshot: COPY.screenshot,
      settings: COPY.settings,
      scoring: COPY.scoring,
      help: COPY.help,
      about: COPY.about,
      history: COPY.history
    }
    const withDigit = collectCopyStrings(pages)
      .map(({ path, text }) => ({
        path,
        text: text.replaceAll(COPY.shortcuts.primaryLabel, '').replaceAll('{max}', '')
      }))
      .filter(({ text }) => /\d/.test(text))
    expect(withDigit.map(({ path, text }) => path + ': ' + text)).toEqual([])
  })

  it('nav, home and about keys are pinned', () => {
    expect(Object.keys(COPY.nav).sort()).toEqual(['hints', 'label', 'labels'])
    expect(COPY.nav.label).toBe('CHECKIFY sections')
    expect(COPY.nav.labels).toEqual({
      home: 'Home',
      'check-text': 'Check Text',
      'check-url': 'Check URL',
      screenshot: 'Screenshot',
      history: 'History',
      settings: 'Settings',
      help: 'Help & Support',
      about: 'About'
    })
    expect(COPY.nav.hints).toEqual({
      'check-text': 'Type or paste a claim.',
      'check-url': 'Paste a link to a web page.',
      screenshot: 'Drag over text on your screen.'
    })
    expect(Object.keys(COPY.home).sort()).toEqual([
      'explanation',
      'openSettings',
      'shortcutHint',
      'shortcutInactive',
      'startTitle'
    ])
    expect(COPY.home.shortcutHint).toBe('Press Ctrl+Shift+F9 to check a claim on screen.')
    expect(COPY.home.openSettings).toBe('Open Settings')
    expect(COPY.home.startTitle).toBe('Start a check')
    expect(Object.keys(COPY.about).sort()).toEqual(['description', 'privacy'])
    expect(COPY.shell.tagline).toBe('Evidence support for claims you capture on screen.')
    expect(COPY.shell.version).toBe('Version {version}')
  })

  it('checkText and screenshot keys are pinned; limitNote holds {max}', () => {
    expect(COPY.checkText).toEqual({
      intro:
        'Type or paste one claim. You review it in the next step, and nothing is sent until you select Check claim there.',
      label: 'Claim',
      review: 'Review claim',
      opening: 'Opening the review…',
      opened: 'The claim is open for review in its own window.',
      failed: 'The review could not be opened. Try again.',
      limitNote: 'A claim can have up to {max} characters.'
    })
    expect(COPY.checkText.limitNote).toContain('{max}')
    expect(COPY.screenshot).toEqual({
      intro:
        'Select Start screenshot, then drag over the text you want to check. CHECKIFY hides this window while you select, and the screenshot stays on this computer.',
      start: 'Start screenshot',
      starting: 'Starting…',
      failed: 'The screenshot could not start. Try again.',
      shortcutTip: 'In any app, Ctrl+Shift+F9 does the same.'
    })
    expect(COPY.screenshot.shortcutTip).toContain(COPY.shortcuts.primaryLabel)
    expect(COPY.checkText.intro).toContain(COPY.claim.confirm)
  })

  it('home.shortcutHint names COPY.shortcuts.primaryLabel', () => {
    expect(COPY.home.shortcutHint).toContain(COPY.shortcuts.primaryLabel)
    expect(COPY.home.shortcutInactive).toContain(COPY.shortcuts.primaryLabel)
  })

  it('COPY.nav.hints keys are the check entries', () => {
    expect(Object.keys(COPY.nav.hints)).toEqual(['check-text', 'check-url', 'screenshot'])
    for (const key of Object.keys(COPY.nav.hints)) {
      expect(NAV_IDS as readonly string[]).toContain(key)
    }
  })

  it('names the shortcut keys as the accelerators do, in the labels, the how-to and the tray tooltip', () => {
    const primary = SHORTCUT_ACCELERATORS.primary.replace('Control', 'Ctrl')
    expect(COPY.shortcuts.primaryLabel).toBe(primary)
    expect(COPY.shortcuts.howTo).toContain(primary)
    expect(COPY.tray.tooltip).toContain(primary)
    expect(COPY.tray.tooltipInactive).toContain(primary)
    expect(COPY.shortcuts.printScreenLabel).toBe(
      SHORTCUT_ACCELERATORS['print-screen'].replace('PrintScreen', 'Print Screen')
    )
  })
})
