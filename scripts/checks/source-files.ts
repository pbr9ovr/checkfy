import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT: string = fileURLToPath(new URL('../../', import.meta.url))

const TEST_FILE = /\.(?:test|spec)\./
const RENDERER_TEST_DIR = 'src/renderer/test/'

function toPosix(path: string): string {
  return path.replace(/\\/g, '/')
}

export function listSourceFiles(dirs: string[], exts: string[]): Array<{ path: string; text: string }> {
  const files: Array<{ path: string; text: string }> = []
  for (const dir of dirs) {
    const base = toPosix(dir).replace(/\/+$/, '')
    const absoluteBase = join(REPO_ROOT, base)
    for (const entry of readdirSync(absoluteBase, { recursive: true, encoding: 'utf8' })) {
      const path = `${base}/${toPosix(entry)}`
      if (!exts.includes(extname(path))) continue
      if (TEST_FILE.test(path) || path.startsWith(RENDERER_TEST_DIR)) continue
      const absolute = join(absoluteBase, entry)
      if (!statSync(absolute).isFile()) continue
      files.push({ path, text: readFileSync(absolute, 'utf8') })
    }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
