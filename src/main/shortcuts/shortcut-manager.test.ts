import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnippingKeySetting } from './print-screen-setting'
import { createShortcutManager, type GlobalShortcutLike } from './shortcut-manager'

const PRIMARY = 'Control+Shift+F9'
const PRINT_SCREEN = 'PrintScreen'

/** Stands in for Electron's globalShortcut, with the ways Windows can refuse a key. */
class FakeGlobalShortcut implements GlobalShortcutLike {
  readonly taken = new Set<string>()
  readonly throwing = new Set<string>()
  readonly unconfirmed = new Set<string>()
  readonly callbacks = new Map<string, () => void>()
  readonly registerCalls: string[] = []
  readonly unregisterCalls: string[] = []

  register(accelerator: string, callback: () => void): boolean {
    this.registerCalls.push(accelerator)
    if (this.throwing.has(accelerator)) throw new Error('register blew up')
    if (this.taken.has(accelerator)) return false
    if (!this.unconfirmed.has(accelerator)) this.callbacks.set(accelerator, callback)
    return true
  }

  unregister(accelerator: string): void {
    this.unregisterCalls.push(accelerator)
    this.callbacks.delete(accelerator)
  }

  isRegistered(accelerator: string): boolean {
    return this.callbacks.has(accelerator)
  }

  press(accelerator: string): void {
    this.callbacks.get(accelerator)?.()
  }
}

let globalShortcut: FakeGlobalShortcut
let onTrigger: ReturnType<typeof vi.fn<() => void>>
let printScreenSetting: SnippingKeySetting

function makeManager() {
  return createShortcutManager({
    globalShortcut,
    readPrintScreenSetting: async () => printScreenSetting,
    onTrigger
  })
}

beforeEach(() => {
  globalShortcut = new FakeGlobalShortcut()
  onTrigger = vi.fn<() => void>()
  printScreenSetting = 'off'
})

describe('createShortcutManager', () => {
  it('status before apply: primary requested and off, Print Screen not requested and off', () => {
    expect(makeManager().getStatus()).toEqual({
      primary: { key: 'primary', accelerator: PRIMARY, requested: true, state: 'off', reason: null },
      printScreen: {
        key: 'print-screen',
        accelerator: PRINT_SCREEN,
        requested: false,
        state: 'off',
        reason: null
      }
    })
    expect(globalShortcut.registerCalls).toEqual([])
  })

  it('registers Control+Shift+F9 and reports it active', async () => {
    const status = await makeManager().apply({ printScreen: false })

    expect(globalShortcut.registerCalls).toEqual([PRIMARY])
    expect(status.primary).toEqual({
      key: 'primary',
      accelerator: PRIMARY,
      requested: true,
      state: 'active',
      reason: null
    })
  })

  it('register returning false is failed/in-use', async () => {
    globalShortcut.taken.add(PRIMARY)

    const status = await makeManager().apply({ printScreen: false })

    expect(status.primary).toMatchObject({ state: 'failed', reason: 'in-use' })
  })

  it('register true but isRegistered false is failed/in-use (never assumed)', async () => {
    globalShortcut.unconfirmed.add(PRIMARY)

    const status = await makeManager().apply({ printScreen: false })

    expect(status.primary).toMatchObject({ state: 'failed', reason: 'in-use' })
  })

  it('register throwing is failed/error', async () => {
    globalShortcut.throwing.add(PRIMARY)

    const status = await makeManager().apply({ printScreen: false })

    expect(status.primary).toMatchObject({ state: 'failed', reason: 'error' })
  })

  it('never unregisters a binding it does not hold', async () => {
    globalShortcut.taken.add(PRIMARY)
    globalShortcut.unconfirmed.add(PRINT_SCREEN)
    const manager = makeManager()

    await manager.apply({ printScreen: true })
    await manager.apply({ printScreen: false })
    manager.dispose()

    expect(globalShortcut.unregisterCalls).toEqual([])
  })

  it('Print Screen not requested: never registered, state off', async () => {
    const readSetting = vi.fn(async () => printScreenSetting)
    const manager = createShortcutManager({
      globalShortcut,
      readPrintScreenSetting: readSetting,
      onTrigger
    })

    const status = await manager.apply({ printScreen: false })

    expect(globalShortcut.registerCalls).not.toContain(PRINT_SCREEN)
    expect(readSetting).not.toHaveBeenCalled()
    expect(status.printScreen).toMatchObject({ requested: false, state: 'off', reason: null })
  })

  it('Print Screen requested, Windows setting off: registered and active', async () => {
    printScreenSetting = 'off'

    const status = await makeManager().apply({ printScreen: true })

    expect(globalShortcut.registerCalls).toContain(PRINT_SCREEN)
    expect(status.printScreen).toEqual({
      key: 'print-screen',
      accelerator: PRINT_SCREEN,
      requested: true,
      state: 'active',
      reason: null
    })
  })

  it('Print Screen requested but taken: failed/in-use while the primary stays active', async () => {
    globalShortcut.taken.add(PRINT_SCREEN)

    const status = await makeManager().apply({ printScreen: true })

    expect(status.printScreen).toMatchObject({ requested: true, state: 'failed', reason: 'in-use' })
    expect(status.primary).toMatchObject({ state: 'active', reason: null })
  })

  it('Print Screen requested with the Windows setting on: not registered, failed/windows-setting', async () => {
    printScreenSetting = 'on'

    const status = await makeManager().apply({ printScreen: true })

    expect(globalShortcut.registerCalls).not.toContain(PRINT_SCREEN)
    expect(status.printScreen).toMatchObject({
      requested: true,
      state: 'failed',
      reason: 'windows-setting'
    })
    expect(status.primary.state).toBe('active')
  })

  it('Windows setting on releases a Print Screen binding it already holds', async () => {
    const manager = makeManager()
    await manager.apply({ printScreen: true })
    expect(globalShortcut.isRegistered(PRINT_SCREEN)).toBe(true)

    printScreenSetting = 'on'
    const status = await manager.apply({ printScreen: true })

    expect(globalShortcut.unregisterCalls).toEqual([PRINT_SCREEN])
    expect(globalShortcut.isRegistered(PRINT_SCREEN)).toBe(false)
    expect(status.printScreen).toMatchObject({ state: 'failed', reason: 'windows-setting' })

    // The binding was released and `held` cleared: a later dispose does not unregister it again.
    manager.dispose()
    expect(globalShortcut.unregisterCalls).toEqual([PRINT_SCREEN, PRIMARY])
  })

  it('Windows setting unknown: the registration result decides', async () => {
    printScreenSetting = 'unknown'

    const registered = await makeManager().apply({ printScreen: true })
    expect(registered.printScreen).toMatchObject({ state: 'active', reason: null })

    globalShortcut = new FakeGlobalShortcut()
    globalShortcut.taken.add(PRINT_SCREEN)
    const refused = await makeManager().apply({ printScreen: true })
    expect(refused.printScreen).toMatchObject({ state: 'failed', reason: 'in-use' })
  })

  it('turning Print Screen off unregisters it', async () => {
    const manager = makeManager()
    await manager.apply({ printScreen: true })

    const status = await manager.apply({ printScreen: false })

    expect(globalShortcut.unregisterCalls).toEqual([PRINT_SCREEN])
    expect(globalShortcut.isRegistered(PRINT_SCREEN)).toBe(false)
    expect(status.printScreen).toMatchObject({ requested: false, state: 'off', reason: null })
    expect(status.primary.state).toBe('active')
  })

  it('apply again retries a failed binding and does not re-register an active one', async () => {
    globalShortcut.taken.add(PRIMARY)
    const manager = makeManager()
    const first = await manager.apply({ printScreen: true })
    expect(first.primary).toMatchObject({ state: 'failed', reason: 'in-use' })
    expect(first.printScreen.state).toBe('active')

    globalShortcut.taken.delete(PRIMARY)
    globalShortcut.registerCalls.length = 0
    const second = await manager.apply({ printScreen: true })

    expect(globalShortcut.registerCalls).toEqual([PRIMARY])
    expect(second.primary).toMatchObject({ state: 'active', reason: null })
    expect(second.printScreen.state).toBe('active')

    globalShortcut.registerCalls.length = 0
    await manager.apply({ printScreen: true })
    expect(globalShortcut.registerCalls).toEqual([])
  })

  it('overlapping applies run in order, so the last choice wins', async () => {
    let finishRead: (setting: SnippingKeySetting) => void = () => {}
    let reads = 0
    const manager = createShortcutManager({
      globalShortcut,
      readPrintScreenSetting: () => {
        reads += 1
        return new Promise<SnippingKeySetting>((resolve) => {
          finishRead = resolve
        })
      },
      onTrigger
    })

    const turnedOn = manager.apply({ printScreen: true })
    const turnedOff = manager.apply({ printScreen: false })
    await vi.waitFor(() => expect(reads).toBe(1))
    finishRead('off')
    await turnedOn
    const status = await turnedOff

    expect(status.printScreen).toMatchObject({ requested: false, state: 'off', reason: null })
    expect(globalShortcut.isRegistered(PRINT_SCREEN)).toBe(false)
  })

  it('a failing Windows setting read is treated as unknown', async () => {
    const manager = createShortcutManager({
      globalShortcut,
      readPrintScreenSetting: async () => {
        throw new Error('reg.exe unavailable')
      },
      onTrigger
    })

    const status = await manager.apply({ printScreen: true })

    expect(status.printScreen).toMatchObject({ state: 'active', reason: null })
  })

  it('both shortcuts call onTrigger', async () => {
    await makeManager().apply({ printScreen: true })

    globalShortcut.press(PRIMARY)
    expect(onTrigger).toHaveBeenCalledTimes(1)
    globalShortcut.press(PRINT_SCREEN)
    expect(onTrigger).toHaveBeenCalledTimes(2)
  })

  it('dispose unregisters only what this manager holds', async () => {
    globalShortcut.taken.add(PRINT_SCREEN)
    const manager = makeManager()
    await manager.apply({ printScreen: true })

    manager.dispose()

    expect(globalShortcut.unregisterCalls).toEqual([PRIMARY])
  })

  it('getStatus returns copies the caller cannot use to change the manager', async () => {
    const manager = makeManager()
    await manager.apply({ printScreen: false })

    const status = manager.getStatus()
    status.primary.state = 'failed'
    status.primary.reason = 'error'
    status.printScreen.requested = true

    expect(manager.getStatus()).toEqual({
      primary: { key: 'primary', accelerator: PRIMARY, requested: true, state: 'active', reason: null },
      printScreen: {
        key: 'print-screen',
        accelerator: PRINT_SCREEN,
        requested: false,
        state: 'off',
        reason: null
      }
    })
  })
})
