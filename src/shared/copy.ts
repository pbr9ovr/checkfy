export const COPY = {
  app: {
    name: 'CHECKFY',
    windowsOnly: 'CHECKFY runs on Windows only.'
  },
  shell: {
    tagline: 'Evidence support for claims you capture on screen.',
    version: 'Version {version}'
  }
} as const

export function fillCopy(
  template: string,
  values: Readonly<Record<string, string | number>>
): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    if (!Object.hasOwn(values, name)) {
      throw new Error(`fillCopy: no value for {${name}}`)
    }
    return String(values[name])
  })
}
