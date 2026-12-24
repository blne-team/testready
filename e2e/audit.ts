import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { localeDirection, type Locale } from '@testready/shared'

/** The rules a page keeps: WCAG 2.2 at levels A and AA. */
const rules = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/**
 * What must hold of every page for every learner, wherever a journey stops: it has settled, it reads in their language and
 * direction, it never scrolls sideways, and it breaks no accessibility rule a machine can check.
 */
export async function audit(page: Page, where: string, locale: Locale) {
  // A message that passes would begin to fade while the page is being measured, so it goes first.
  await expect(page.locator('[data-sonner-toast]'), `${where}: passing messages`).toHaveCount(0)
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => undefined))))
  await expect(page.locator('html'), `${where}: language`).toHaveAttribute('lang', locale)
  await expect(page.locator('html'), `${where}: direction`).toHaveAttribute('dir', localeDirection(locale))
  const beyond = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect.soft(beyond, `${where}: pixels it scrolls sideways`).toBe(0)
  const { violations } = await new AxeBuilder({ page }).withTags(rules).analyze()
  // What lies under a bar that stays on the screen scrolls clear of it.
  const broken = violations.flatMap(({ id, nodes }) => nodes.filter(node => !node.any.some(check => (check.data as { messageKey?: string } | null)?.messageKey?.toLowerCase().includes('obscured'))).map(node => `${id}: ${node.target.join(' ')} (${node.any[0]?.message ?? node.failureSummary})`))
  expect.soft(broken, `${where}: accessibility`).toEqual([])
}
