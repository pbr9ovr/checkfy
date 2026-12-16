import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { REPO_ROOT } from './source-files'

/**
 * Every file under `dir`, whatever its extension, read as latin1 so a binary file keeps one character per
 * byte and nothing is skipped. Paths are repo-relative with POSIX separators, in a stable order.
 */
export function listBuiltFiles(dir: string): Array<{ path: string; text: string }> {
  if (!existsSync(dir)) throw new Error(`No build output at ${dir}; run the build first`)
  const files: Array<{ path: string; text: string }> = []
  for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const absolute = join(dir, entry)
    if (!statSync(absolute).isFile()) continue
    files.push({ path: relative(REPO_ROOT, absolute).replace(/\\/g, '/'), text: readFileSync(absolute, 'latin1') })
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
