import { describe, expect, it } from 'vitest'
import config from '../electron.vite.config'

function flatten(value: unknown): unknown[] {
  return Array.isArray(value) ? value.flatMap(flatten) : [value]
}

function rendererConfig(): NonNullable<typeof config.renderer> {
  if (config.renderer === undefined) {
    throw new Error('electron.vite.config has no renderer section')
  }
  return config.renderer
}

function mainConfig(): NonNullable<typeof config.main> {
  if (config.main === undefined) {
    throw new Error('electron.vite.config has no main section')
  }
  return config.main
}

describe('electron.vite.config main', () => {
  it('main build emits the app icon', () => {
    const names = flatten(mainConfig().plugins).map((plugin) =>
      typeof plugin === 'object' && plugin !== null && 'name' in plugin ? plugin.name : undefined
    )
    expect(names).toContain('checkfy-app-icon')
  })
})

describe('electron.vite.config renderer', () => {
  it('renderer only reads RENDERER_VITE_ env vars', () => {
    expect(rendererConfig().envPrefix).toEqual(['RENDERER_VITE_'])
  })

  it('renderer uses the CSP plugin', () => {
    const names = flatten(rendererConfig().plugins).map((plugin) =>
      typeof plugin === 'object' && plugin !== null && 'name' in plugin ? plugin.name : undefined
    )
    expect(names).toContain('checkfy-csp')
  })
})
