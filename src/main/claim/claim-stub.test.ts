import { describe, expect, it, vi } from 'vitest'
import { findBannedWording } from '../../../scripts/checks/wording-rules'
import { COPY } from '../../shared/copy'
import { createClaimStub } from './claim-stub'
import { confirmClaimText, type ConfirmedClaim } from './confirmed-claim'

function mintClaim(text: string): ConfirmedClaim {
  const minted = confirmClaimText(text, 'screenshot')
  if (!minted.ok) throw new Error('the test claim must be valid')
  return minted.claim
}

describe('claim stub', () => {
  it('shows an info box with the stub copy and the OK button', () => {
    const showMessageBox = vi.fn()

    const result = createClaimStub(showMessageBox)(mintClaim('The moon is made of rock'), { image: null })

    expect(result).toBeUndefined()
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(showMessageBox).toHaveBeenCalledWith({
      type: 'info',
      title: COPY.app.name,
      message: COPY.claim.stubTitle,
      detail: COPY.claim.stubDetail,
      buttons: [COPY.capture.ok],
      noLink: true
    })
  })

  it('does not put the claim text in the box', () => {
    const showMessageBox = vi.fn()

    createClaimStub(showMessageBox)(mintClaim('A very particular claim'), { image: null })

    expect(JSON.stringify(showMessageBox.mock.calls)).not.toContain('particular')
  })

  it('built texts have no banned wording', () => {
    const showMessageBox = vi.fn()

    createClaimStub(showMessageBox)(mintClaim('The moon is made of rock'), { image: null })

    const texts = showMessageBox.mock.calls.flatMap(([options]) => [
      options.title,
      options.message,
      options.detail,
      ...options.buttons
    ])
    expect(texts).toHaveLength(4)
    for (const text of texts) expect(findBannedWording(text)).toEqual([])
  })

  it('does not wait for the box and logs a rejected one', async () => {
    const failure = new Error('box failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const showMessageBox = vi.fn(() => Promise.reject(failure))

    const handler = createClaimStub(showMessageBox)

    expect(handler(mintClaim('The moon is made of rock'), { image: null })).toBeUndefined()
    await new Promise((resolve) => setImmediate(resolve))

    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure)
    consoleError.mockRestore()
  })
})
