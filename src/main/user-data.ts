import { isAbsolute } from 'node:path'

/** Lets the smoke test point the app at an isolated, absolute userData directory. */
export function applyUserDataOverride(
  env: Readonly<Record<string, string | undefined>>,
  setPath: (name: 'userData', path: string) => void
): void {
  const dir = env.CHECKFY_USER_DATA_DIR
  if (dir && isAbsolute(dir)) {
    setPath('userData', dir)
  }
}
