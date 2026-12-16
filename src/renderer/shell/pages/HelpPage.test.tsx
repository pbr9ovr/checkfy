import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from '../../../shared/category'
import { COPY } from '../../../shared/copy'
import { expectNoBannedWording } from '../../test/assertions'
import { HelpPage } from './HelpPage'

describe('HelpPage', () => {
  it('shows what CHECKFY measures, how to read the labels, starting a check with the shortcut, setup with claude, the five limits and what to do when a check does not finish', () => {
    const { container } = render(<HelpPage />)

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.help })).toBeInTheDocument()
    expect(container.querySelector('.shell-page-help')).not.toBeNull()

    // Six sections, each named by its own heading, in this order.
    const sections = [...container.querySelectorAll('.shell-page-help > section')]
    expect(
      sections.map((section) => section.querySelector('h2')?.textContent)
    ).toEqual([
      COPY.help.measuresTitle,
      COPY.help.labelsTitle,
      COPY.help.startTitle,
      COPY.help.setupTitle,
      COPY.help.limitsTitle,
      COPY.help.troubleTitle
    ])
    for (const section of sections) {
      const heading = section.querySelector('h2') as HTMLElement
      expect(section).toHaveAttribute('aria-labelledby', heading.id)
    }

    expect(within(sections[0] as HTMLElement).getByText(COPY.help.measures)).toBeInTheDocument()

    // The labels section is the scoring explanation, with its six categories.
    const labels = sections[1] as HTMLElement
    expect(labels).toHaveClass('scoring')
    expect(labels.querySelectorAll('dt .category-label')).toHaveLength(EVIDENCE_CATEGORIES.length)
    for (const category of EVIDENCE_CATEGORIES) {
      expect(within(labels).getByText(COPY.scoring.categories[category])).toBeInTheDocument()
    }
    expect(within(labels).getByText(COPY.category.caption)).toBeInTheDocument()

    const start = sections[2] as HTMLElement
    expect(within(start).getByText(COPY.help.start)).toBeInTheDocument()
    expect(COPY.help.start).toContain(COPY.shortcuts.primaryLabel)
    expect(within(start).getByText(COPY.help.review)).toBeInTheDocument()

    const setup = sections[3] as HTMLElement
    expect(within(setup).getByText(COPY.help.setup)).toBeInTheDocument()
    expect(COPY.help.setup).toContain('claude')

    const limits = sections[4] as HTMLElement
    const items = [...limits.querySelectorAll('ul > li')].map((item) => item.textContent)
    expect(items).toEqual([
      COPY.help.limits.search,
      COPY.help.limits.model,
      COPY.help.limits.ocr,
      COPY.help.limits.url,
      COPY.help.limits.connection
    ])

    expect(within(sections[5] as HTMLElement).getByText(COPY.help.trouble)).toBeInTheDocument()
  })

  it('help.start names Check URL', () => {
    render(<HelpPage />)
    expect(COPY.help.start).toContain(COPY.nav.labels['check-url'])
    expect(screen.getByText(COPY.help.start)).toBeInTheDocument()
  })

  it('has no link, no button and no digit other than the shortcut name', () => {
    const { container } = render(<HelpPage />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(container.querySelector('a, button, input, select, textarea, [role="button"]')).toBeNull()
    // The shell page frame adds no digit; only the shortcut name carries one.
    const text = (container.textContent ?? '').replaceAll(COPY.shortcuts.primaryLabel, '')
    expect(text).not.toMatch(/\d/)
    expect(container.textContent).toContain(COPY.shortcuts.primaryLabel)
  })

  it('has no banned wording', () => {
    const { container } = render(<HelpPage />)
    expectNoBannedWording(container)
  })
})
