import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { COPY } from '../../../src/shared/copy'
import { navTitle, type NavId } from '../../../src/shared/nav'

// A step for the specs that read a page of the CHECKFY window. This file is not a spec (its name does not
// match `**/*.spec.ts`), so Playwright loads it only through the specs that import it.

/** Opens a page from the sidebar and waits until its heading is on screen. */
export async function openShellPage(page: Page, id: NavId): Promise<void> {
  await page
    .getByRole('navigation', { name: COPY.nav.label })
    .getByRole('button', { name: COPY.nav.labels[id], exact: true })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: navTitle(id) })).toBeVisible()
}
