/** The only platform check in src/, and the only reader of process.platform. */
export function isSupportedPlatform(platform: string = process.platform): boolean {
  return platform === 'win32'
}
