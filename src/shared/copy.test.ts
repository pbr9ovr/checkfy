import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from './category'
import { COPY, fillCopy } from './copy'
import { NAV_IDS } from './nav'
import { collectCopyStrings } from '../../scripts/checks/wording-rules'
import { SHORTCUT_ACCELERATORS } from './shortcuts'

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
  it('app name is CHECKFY', () => {
    expect(COPY.app.name).toBe('CHECKFY')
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
    expect(COPY.capture.failedDetail).toContain('Screenshot in CHECKFY')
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
    })
    expect(COPY.help).toEqual({
      measuresTitle: 'What CHECKFY measures',
      measures:
        'CHECKFY shows how the evidence it finds on the web leans on a claim. It looks at the sources, not at the claim, so a label sums up what was found and nothing more.',
      labelsTitle: 'How to read the labels',
      startTitle: 'Starting a check',
      start:
        'Press Ctrl+Shift+F9 in any app and drag over the text you want to check. You can also open Screenshot to do the same from here, or type or paste a claim in Check Text.',
      review:
        'Every check stops at a review step. You can edit the claim there, and nothing is sent until you select Check claim.',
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
        connection: 'A check needs an internet connection and a signed-in Claude command-line app.'
      },
      troubleTitle: 'If a check does not finish',
      trouble:
        'CHECKFY then says why and shows no label. Check that you are online and that the Claude command-line app is signed in, then check the claim again.'
    })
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
      about: COPY.about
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
    expect(COPY.nav.label).toBe('CHECKFY sections')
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
        'Select Start screenshot, then drag over the text you want to check. CHECKFY hides this window while you select, and the screenshot stays on this computer.',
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
