import type { Locator } from '@playwright/test'
import { course, setQuestions } from '../course.ts'
import { expect, test, type Person } from '../people.ts'

/** Tabs until `target` has the focus, and fails if it never gets it or if the focus cannot be seen on the way. */
async function tabTo({ page }: Person, target: Locator) {
  for (let presses = 0; presses < 60; presses++) {
    await page.keyboard.press('Tab')
    const seen = await page.evaluate(() => {
      const focused = document.activeElement as HTMLElement
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(focused)
      return focused === document.body || (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none'
    })
    if (await target.evaluate(element => element === document.activeElement)) return expect(seen, 'the focus is visible').toBe(true)
  }
  throw new Error('The keyboard never reaches it')
}

test('someone without a pointer practises from the address to the results', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.open('/practice')
  await expect(learner.link(new RegExp(course.set))).toBeVisible()
  const press = async (target: Locator, key = 'Enter') => { await tabTo(learner, target); await page.keyboard.press(key) }
  await press(learner.link(new RegExp(course.set)))
  await press(learner.button(words('savedStart')))
  await expect(page.getByText(setQuestions[0]!.prompt)).toBeVisible()
  await press(page.getByRole('button').filter({ has: page.getByText('3 A', { exact: true }) }), 'Space')
  await expect(page.getByRole('status').filter({ hasText: words('practiceCorrect') })).toBeVisible()
  await press(learner.button(words('practiceNextBtn')))
  await expect(page.getByText(setQuestions[1]!.prompt)).toBeVisible()
  await press(learner.button(words('practiceEnd')))
  const ask = page.getByRole('alertdialog')
  await expect(ask).toBeVisible()
  // A dialog takes the focus, and gives it back when it is dismissed.
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await expect(learner.button(words('practiceEnd'))).toBeFocused()
  await page.keyboard.press('Enter')
  await press(ask.getByRole('button', { name: words('practiceEnd') }))
  await expect(page.getByText(words('practiceScoreOfAnswered', { correct: 1, answered: 1, total: 3 }))).toBeVisible()
})
