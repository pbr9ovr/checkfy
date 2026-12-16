import { CHECKFY_DEFAULT_MODEL_ID, type CheckResult } from '../../shared/check'
import type { ClaimDraft } from '../../shared/claim'
import { COPY } from '../../shared/copy'
import {
  summarizeHistoryEntry,
  type HistoryEntry,
  type HistoryImage,
  type HistoryPage
} from '../../shared/history'
import { BRIDGE_METHODS, type CheckfyBridge } from '../../shared/ipc'
import { MODEL_OPTIONS, type ModelSelectionState } from '../../shared/model-options'
import type { EditableSettings } from '../../shared/settings'
import { SHORTCUT_ACCELERATORS, type ShortcutPreferences, type ShortcutStatus } from '../../shared/shortcuts'
import type { UrlClaimResult } from '../../shared/url-claim'

/** The status the fake bridge reports: Ctrl+Shift+F9 active, Print Screen not requested. */
export const FAKE_SHORTCUT_STATUS: ShortcutStatus = {
  primary: {
    key: 'primary',
    accelerator: SHORTCUT_ACCELERATORS.primary,
    requested: true,
    state: 'active',
    reason: null
  },
  printScreen: {
    key: 'print-screen',
    accelerator: SHORTCUT_ACCELERATORS['print-screen'],
    requested: false,
    state: 'off',
    reason: null
  }
}

/** The model list the fake bridge reports: the three options, with the default selected. */
export const FAKE_MODEL_STATE: ModelSelectionState = {
  options: MODEL_OPTIONS,
  selectedId: 'checkfy-default'
}

/** The editable settings the fake bridge reports: History is on. */
export const FAKE_EDITABLE_SETTINGS: EditableSettings = {
  historyEnabled: true
}

/** The answer the fake bridge gives to `fetchUrlClaim`: a headline that was not cut. */
export const FAKE_URL_CLAIM_RESULT: UrlClaimResult = {
  ok: true,
  headline: 'City council approves new bike lanes downtown',
  cut: false
}

/** A found-text draft with a tiny stand-in image, for tests that need the review window to have a draft. */
export const FAKE_CLAIM_DRAFT: ClaimDraft = {
  text: 'Water boils at 100 degrees Celsius at sea level.',
  source: 'screenshot',
  ocr: 'found',
  truncated: false,
  image: { png: new Uint8Array([137, 80, 78, 71]), width: 320, height: 40 }
}

/** A draft for a claim that started as typed text: no OCR outcome and no image. */
export const FAKE_TEXT_CLAIM_DRAFT: ClaimDraft = {
  text: FAKE_CLAIM_DRAFT.text,
  source: 'text',
  ocr: null,
  truncated: false,
  image: null
}

/** A rated result with two supporting and one contradicting citation (rating 6). */
export const FAKE_CHECK_RESULT: CheckResult = {
  checkId: 'check-fake-1',
  claim: 'Water boils at 100 degrees Celsius at sea level.',
  source: 'screenshot',
  status: 'rated',
  rating: 6,
  supporting: [
    {
      id: 'r1',
      url: 'https://example.org/boiling',
      title: 'Boiling point of water',
      snippet: 'At sea level water boils at 100 degrees Celsius.'
    },
    {
      id: 'r2',
      url: 'https://example.com/water',
      title: 'Water and heat',
      snippet: 'Pure water reaches its boiling point at 100 degrees Celsius under standard pressure.'
    }
  ],
  contradicting: [
    {
      id: 'r3',
      url: 'https://example.net/altitude',
      title: 'Boiling point and altitude',
      snippet: 'At high altitude water boils below 100 degrees Celsius.'
    }
  ],
  explanation:
    'Two sources support the claim and one reports a lower boiling point at altitude.',
  reasoning:
    'Sources [r1] and [r2] state that water boils at 100 degrees Celsius at standard pressure. ' +
    'Source [r3] reports a lower boiling point at high altitude, where the pressure is lower.',
  modelId: CHECKFY_DEFAULT_MODEL_ID,
  finishedAt: '2026-01-01T00:00:00.000Z'
}

/** An N/A result: the search found nothing, so there is no rating and no citation. */
export const FAKE_CHECK_RESULT_NO_RESULTS: CheckResult = {
  checkId: 'check-fake-2',
  claim: FAKE_CHECK_RESULT.claim,
  source: 'screenshot',
  status: 'no-results',
  rating: null,
  supporting: [],
  contradicting: [],
  explanation: COPY.check.status.noResults,
  reasoning: '',
  modelId: CHECKFY_DEFAULT_MODEL_ID,
  finishedAt: '2026-01-01T00:00:00.000Z'
}

/**
 * A saved text check: `FAKE_CHECK_RESULT` (rated 6) as a typed claim, so it has no screenshot. The
 * shared result says `screenshot`, which would be a screenshot check without an image.
 */
export const FAKE_HISTORY_ENTRY: HistoryEntry = {
  version: 1,
  id: '1765886400000-0a1b2c3d',
  savedAt: '2026-01-01T00:00:01.000Z',
  category: 'leans-toward',
  result: { ...FAKE_CHECK_RESULT, source: 'text' },
  screenshot: null
}

/** A saved screenshot check: `FAKE_CHECK_RESULT` itself, with the size of `FAKE_HISTORY_IMAGE`. */
export const FAKE_HISTORY_SCREENSHOT_ENTRY: HistoryEntry = {
  version: 1,
  id: '1765886300000-1a2b3c4d',
  savedAt: '2026-01-01T00:00:01.000Z',
  category: 'leans-toward',
  result: FAKE_CHECK_RESULT,
  screenshot: { width: 2, height: 1 }
}

/**
 * The saved screenshot of `FAKE_HISTORY_SCREENSHOT_ENTRY`: a complete 2 by 1 PNG (signature, IHDR, IDAT
 * and IEND), so a page can show it. `FAKE_CLAIM_DRAFT.image` is only a 4-byte stand-in.
 */
export const FAKE_HISTORY_IMAGE: HistoryImage = {
  png: Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0, 123, 64,
    232, 221, 0, 0, 0, 15, 73, 68, 65, 84, 120, 156, 99, 16, 145, 211, 184, 243, 236, 3, 0, 7, 5, 3, 13, 37, 221,
    58, 95, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130
  ]),
  width: 2,
  height: 1
}

/** One page that lists the text entry. */
export const FAKE_HISTORY_PAGE: HistoryPage = {
  entries: [summarizeHistoryEntry(FAKE_HISTORY_ENTRY)],
  hasMore: false,
  recovered: false,
  lastSaveFailed: false
}

/** A page with nothing saved. */
export const FAKE_EMPTY_HISTORY_PAGE: HistoryPage = {
  entries: [],
  hasMore: false,
  recovered: false,
  lastSaveFailed: false
}

function appliedStatus(prefs: ShortcutPreferences): ShortcutStatus {
  return {
    primary: FAKE_SHORTCUT_STATUS.primary,
    printScreen: {
      ...FAKE_SHORTCUT_STATUS.printScreen,
      requested: prefs.printScreen,
      state: prefs.printScreen ? 'active' : 'off'
    }
  }
}

const DEFAULTS: CheckfyBridge = {
  getAppInfo: () => Promise.resolve({ name: 'CHECKIFY', version: '0.0.0-test' }),
  getShortcutStatus: () => Promise.resolve(FAKE_SHORTCUT_STATUS),
  applyShortcuts: (prefs) => Promise.resolve(appliedStatus(prefs)),
  getCaptureFrame: () => Promise.resolve({ ok: false, reason: 'no-session' }),
  submitRegion: () => Promise.resolve({ ok: true }),
  cancelCapture: () => Promise.resolve(undefined),
  getClaimDraft: () => Promise.resolve({ ok: false, reason: 'no-draft' }),
  confirmClaim: () => Promise.resolve({ ok: true }),
  cancelClaim: () => Promise.resolve(undefined),
  getResultState: () => Promise.resolve({ phase: 'idle' }),
  openAnalysis: () => Promise.resolve({ ok: true }),
  openLink: () => Promise.resolve({ ok: true }),
  listModels: () => Promise.resolve(FAKE_MODEL_STATE),
  selectModel: (id) =>
    Promise.resolve(
      id === 'checkfy-default'
        ? { ok: true, state: FAKE_MODEL_STATE }
        : { ok: false, reason: 'not-available', state: FAKE_MODEL_STATE }
    ),
  cancelCheck: () => Promise.resolve(undefined),
  startCapture: () => Promise.resolve(undefined),
  reviewTextClaim: () => Promise.resolve({ ok: true }),
  getSettings: () => Promise.resolve(FAKE_EDITABLE_SETTINGS),
  updateSettings: (patch) => Promise.resolve({ ...FAKE_EDITABLE_SETTINGS, ...patch }),
  fetchUrlClaim: () => Promise.resolve(FAKE_URL_CLAIM_RESULT),
  listHistory: () => Promise.resolve({ ok: true, page: FAKE_EMPTY_HISTORY_PAGE }),
  getHistoryEntry: () => Promise.resolve({ ok: true, entry: FAKE_HISTORY_ENTRY, image: null }),
  deleteHistoryEntry: () => Promise.resolve({ ok: true }),
  clearHistory: () => Promise.resolve({ ok: true }),
  recheckHistoryEntry: () => Promise.resolve({ ok: true }),
  closeWindow: () => Promise.resolve(undefined),
  setStatusHeight: () => Promise.resolve(undefined),
  onCheckStarted: () => () => undefined,
  onCheckProgress: () => () => undefined,
  onCheckFinished: () => () => undefined,
  onHistoryChanged: () => () => undefined
}

/**
 * Installs `window.checkfy` with a default for every bridge method; `overrides` replace the
 * defaults. Returns the installed object. `setup.ts` deletes it after each test.
 */
export function installFakeBridge(overrides: Partial<CheckfyBridge> = {}): CheckfyBridge {
  const bridge = { ...DEFAULTS, ...overrides }
  for (const method of BRIDGE_METHODS) {
    if (typeof bridge[method] !== 'function') {
      throw new Error(`installFakeBridge: no default for ${method}`)
    }
  }
  window.checkfy = bridge
  return bridge
}
