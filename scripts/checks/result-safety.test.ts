import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listSourceFiles, REPO_ROOT } from './source-files'

// The automated half of the result display's safety rules: the renderer shows text and never HTML, a
// native notification is created nowhere and a link out exists only in the main entry, nothing in the result
// folders writes to disk (History in `src/main/history` is the one place that saves a result, and only when it
// is on), and the Windows app identity is set before the app is ready. The files are read as plain text, so a
// comment that names a pattern counts.

type SourceFile = { path: string; text: string }

/** Paths of the files whose text matches `pattern`, leaving out the files that may use it. */
function usesOutside(files: readonly SourceFile[], pattern: RegExp, allowed: readonly string[]): string[] {
  return files.filter((file) => pattern.test(file.text) && !allowed.includes(file.path)).map((file) => file.path)
}

const MAIN_ENTRY = 'src/main/index.ts'

const HTML_INJECTION = /\bdangerouslySetInnerHTML\b|\.\s*(?:innerHTML|outerHTML)\b|\binsertAdjacentHTML\b/
const NEW_NOTIFICATION = /\bnew\s+Notification\s*\(/
const SHELL_OPENER = /\bshell\.openExternal\b/
// A module name closed by its quote, so `fs`, `node:fs` and `fs/promises` match but `./fs-helper` does not.
const FS_IMPORT = new RegExp(
  '(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)([\'"`])(?:node:)?fs(?:/promises)?\\1'
)
const DISK_WRITE = /\bwriteFile|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/

const rendererFiles = listSourceFiles(['src/renderer'], ['.ts', '.tsx'])
const sourceFiles = listSourceFiles(['src'], ['.ts', '.tsx'])
const resultFiles = listSourceFiles(['src/main/result', 'src/renderer/result'], ['.ts', '.tsx'])

describe('the renderer never injects HTML', () => {
  it('scans the files it should', () => {
    const paths = rendererFiles.map((file) => file.path)
    expect(paths).toContain('src/renderer/result/AnalysisView.tsx')
    expect(paths).toContain('src/renderer/result/CheckStatusView.tsx')
    expect(paths).toContain('src/renderer/result/ResultPopup.tsx')
  })

  it('the pattern catches each way in and spares the safe forms', () => {
    for (const text of [
      '<p dangerouslySetInnerHTML={{ __html: x }} />',
      'el.innerHTML = x',
      'el .outerHTML',
      'el.insertAdjacentHTML("beforeend", x)'
    ]) {
      expect(HTML_INJECTION.test(text), text).toBe(true)
    }
    expect(HTML_INJECTION.test('el.textContent = x')).toBe(false)
    expect(HTML_INJECTION.test('const innerHTMLLength = 1')).toBe(false)
    expect(HTML_INJECTION.test('<p>{citation.snippet}</p>')).toBe(false)
  })

  it('no renderer file uses HTML injection', () => {
    expect(usesOutside(rendererFiles, HTML_INJECTION, [])).toEqual([])
  })
})

describe('no native notification anywhere, and links open only in the main entry', () => {
  it('the main entry opens links', () => {
    const entry = sourceFiles.find((file) => file.path === MAIN_ENTRY)
    expect(entry).toBeDefined()
    expect(SHELL_OPENER.test(entry?.text ?? '')).toBe(true)
  })

  it('the patterns catch each use and spare the injected forms', () => {
    for (const text of ['new Notification(options)', 'new  Notification ({ title })']) {
      expect(NEW_NOTIFICATION.test(text), text).toBe(true)
    }
    expect(NEW_NOTIFICATION.test('new NotificationLike()')).toBe(false)
    expect(NEW_NOTIFICATION.test('Notification.isSupported()')).toBe(false)
    expect(SHELL_OPENER.test('shell.openExternal(target)')).toBe(true)
    expect(SHELL_OPENER.test('deps.openExternal(url)')).toBe(false)
    expect(SHELL_OPENER.test('openExternal(url: string): Promise<void>')).toBe(false)
  })

  it('no source file creates a native notification', () => {
    expect(usesOutside(sourceFiles, NEW_NOTIFICATION, [])).toEqual([])
  })

  it('no other source file opens an external page', () => {
    expect(usesOutside(sourceFiles, SHELL_OPENER, [MAIN_ENTRY])).toEqual([])
  })
})

describe('result display keeps nothing on disk', () => {
  it('scans the files it should', () => {
    const paths = resultFiles.map((file) => file.path)
    expect(paths).toContain('src/main/result/latest-result.ts')
    expect(paths).toContain('src/renderer/result/AnalysisView.tsx')
    expect(paths).toContain('src/renderer/result/ResultPopup.tsx')
    expect(paths).toContain('src/main/result/popup-window.ts')
  })

  it('the patterns catch each way to the disk and spare look-alikes', () => {
    for (const text of [
      "import { readFileSync } from 'node:fs'",
      "import fs from 'fs'",
      "import { writeFile } from 'fs/promises'",
      "const fs = require('node:fs')",
      "const fs = await import('fs/promises')"
    ]) {
      expect(FS_IMPORT.test(text), text).toBe(true)
    }
    for (const text of ["import { x } from './fs-helper'", "import { x } from 'offset'", "import y from 'fsevents'"]) {
      expect(FS_IMPORT.test(text), text).toBe(false)
    }
    for (const text of ['writeFile(path, data)', 'writeFileSync(path, data)', 'localStorage.setItem(a, b)', 'sessionStorage.clear()', 'indexedDB.open(name)']) {
      expect(DISK_WRITE.test(text), text).toBe(true)
    }
    expect(DISK_WRITE.test('overwriteFileName')).toBe(false)
    expect(DISK_WRITE.test('const stored = latest.get()')).toBe(false)
  })

  it('no result file imports fs or stores anything', () => {
    expect(usesOutside(resultFiles, FS_IMPORT, [])).toEqual([])
    expect(usesOutside(resultFiles, DISK_WRITE, [])).toEqual([])
  })
})

describe('the app identity', () => {
  const entry = readFileSync(join(REPO_ROOT, 'src', 'main', 'index.ts'), 'utf8')

  it('index.ts sets the AppUserModelID from APP_ID before the app is ready', () => {
    expect(entry).toMatch(/import\s*\{\s*APP_ID\s*\}\s*from\s*['"]\.\.\/shared\/app-id['"]/)
    const setId = entry.indexOf('app.setAppUserModelId(APP_ID)')
    const ready = entry.indexOf('app.whenReady()')
    expect(setId).toBeGreaterThanOrEqual(0)
    expect(ready).toBeGreaterThanOrEqual(0)
    expect(setId).toBeLessThan(ready)
  })
})
