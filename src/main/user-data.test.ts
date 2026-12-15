import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { applyUserDataOverride } from './user-data'

describe('applyUserDataOverride', () => {
  it('sets userData from CHECKFY_USER_DATA_DIR', () => {
    const setPath = vi.fn()
    const dir = resolve('checkfy-test-user-data')

    applyUserDataOverride({ CHECKFY_USER_DATA_DIR: dir }, setPath)

    expect(setPath).toHaveBeenCalledTimes(1)
    expect(setPath).toHaveBeenCalledWith('userData', dir)
  })

  it('ignores a relative path', () => {
    const setPath = vi.fn()

    applyUserDataOverride({ CHECKFY_USER_DATA_DIR: 'relative/dir' }, setPath)
    applyUserDataOverride({ CHECKFY_USER_DATA_DIR: '' }, setPath)

    expect(setPath).not.toHaveBeenCalled()
  })

  it('does nothing when unset', () => {
    const setPath = vi.fn()

    applyUserDataOverride({}, setPath)

    expect(setPath).not.toHaveBeenCalled()
  })
})
