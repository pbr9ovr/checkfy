import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from './category'
import { COPY, fillCopy } from './copy'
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
        'title',
        'unavailableTag'
      ].sort()
    )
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
