import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoBannedWording } from './assertions'

function check(markup: React.ReactElement): void {
  const { container } = render(markup)
  expectNoBannedWording(container)
}

describe('expectNoBannedWording', () => {
  it('passes clean markup', () => {
    expect(() =>
      check(
        <main aria-label="Shell" title="CHECKFY">
          <h1>CHECKFY</h1>
          <p>Evidence support for claims you capture on screen.</p>
          <input placeholder="Paste a claim" />
          <img alt="Logo" src="x.png" />
        </main>
      )
    ).not.toThrow()
  })

  it('fails on banned text in content', () => {
    expect(() => check(<p>This is false</p>)).toThrow(/text content/)
    expect(() => check(<p>This is false</p>)).toThrow(/false/i)
  })

  it('fails on banned text in aria-label', () => {
    expect(() => check(<button aria-label="Verdict">Go</button>)).toThrow(
      /aria-label on <button>/
    )
  })

  it('fails on banned text in aria-description', () => {
    expect(() => check(<button aria-description="73% sure">Go</button>)).toThrow(
      /aria-description on <button>/
    )
  })

  it('fails on banned text in title', () => {
    expect(() => check(<span title="Probably fine">x</span>)).toThrow(/title on <span>/)
  })

  it('fails on banned text in placeholder', () => {
    expect(() => check(<input placeholder="Is it true?" />)).toThrow(/placeholder on <input>/)
  })

  it('fails on banned text in alt', () => {
    expect(() => check(<img alt="fake" src="x.png" />)).toThrow(/alt on <img>/)
  })

  it('catches a banned word at the edge of an element with no whitespace around it', () => {
    expect(() =>
      check(
        <div>
          <p>false</p>
          <button>ok</button>
        </div>
      )
    ).toThrow(/"false" \(false\) in text content/)
  })

  it('checks attributes on the root element itself', () => {
    const root = document.createElement('div')
    root.setAttribute('title', 'hoax')
    expect(() => expectNoBannedWording(root)).toThrow(/title on <div>/)
  })

  it('lists every violation in one error', () => {
    const { container } = render(
      <div>
        <p>false</p>
        <button aria-label="Verdict">ok</button>
      </div>
    )
    let message = ''
    try {
      expectNoBannedWording(container)
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('text content')
    expect(message).toContain('aria-label on <button>')
  })
})
