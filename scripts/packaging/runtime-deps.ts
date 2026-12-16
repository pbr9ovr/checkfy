import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'

interface Manifest {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

interface Request {
  name: string
  /** Directory the lookup starts from: the requesting package's directory, or the repository root. */
  fromDir: string
  /** The requesting package's name, or `roots` for a requested root. */
  fromName: string
}

/** Finds `name` the way Node does: `<dir>/node_modules/<name>`, then each parent's, up to `repoRoot`. */
function findPackageDir(name: string, fromDir: string, repoRoot: string): string | undefined {
  let dir = fromDir
  for (;;) {
    // Node never looks in `<...>/node_modules/node_modules`.
    if (basename(dir) !== 'node_modules') {
      const candidate = join(dir, 'node_modules', name)
      if (existsSync(join(candidate, 'package.json'))) return candidate
    }
    if (dir === repoRoot) return undefined
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function readManifest(packageDir: string): Manifest {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as Manifest
}

function toRepoRelativePosix(repoRoot: string, dir: string): string {
  return relative(repoRoot, dir).replace(/\\/g, '/')
}

/**
 * The installed production tree under `roots`: the directories of those packages and of everything they
 * require at runtime (`dependencies`, plus any `optionalDependencies` that are installed). Directories are
 * read straight off disk, so a package's `exports` map cannot hide its `package.json`.
 *
 * Returns sorted, unique, repo-relative POSIX paths such as `node_modules/tesseract.js`.
 */
export function runtimePackageDirs(roots: readonly string[], repoRoot: string): string[] {
  const root = resolve(repoRoot)
  const found = new Set<string>()
  const queue: Request[] = roots.map((name) => ({ name, fromDir: root, fromName: 'roots' }))

  for (let next = 0; next < queue.length; next += 1) {
    const { name, fromDir, fromName } = queue[next]
    const packageDir = findPackageDir(name, fromDir, root)
    if (packageDir === undefined) {
      throw new Error(`Cannot find installed package ${name} required by ${fromName}`)
    }
    if (found.has(packageDir)) continue
    found.add(packageDir)

    const manifest = readManifest(packageDir)
    const optional = Object.keys(manifest.optionalDependencies ?? {})
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      if (!optional.includes(dependency)) queue.push({ name: dependency, fromDir: packageDir, fromName: name })
    }
    for (const dependency of optional) {
      if (findPackageDir(dependency, packageDir, root) !== undefined) {
        queue.push({ name: dependency, fromDir: packageDir, fromName: name })
      }
    }
  }

  return [...found].map((dir) => toRepoRelativePosix(root, dir)).sort()
}
