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
  // The options are one stop, which the arrow keys move through. Checking an answer leads on to the next question.
  const options = setQuestions[0]!.interaction.options!
  const option = (text: string) => page.getByRole('button').filter({ has: page.getByText(text, { exact: true }) })
  await tabTo(learner, option(options[0]!.text))
  for (let at = 0; !options[at]!.correct; at++) await page.keyboard.press('ArrowDown')
  await expect(option(options.find(({ correct }) => correct)!.text)).toBeFocused()
  await page.keyboard.press('Space')
  await press(page.getByRole('button', { name: words('practiceCheck'), exact: true }))
  await expect(page.getByRole('status').filter({ hasText: words('practiceCorrect') })).toBeVisible()
  await expect(learner.button(words('practiceNextBtn'))).toBeFocused()
  await page.keyboard.press('Enter')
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

test('someone goes to a course by typing a part of its name', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await expect(learner.link(words('homeBegin'))).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const search = page.getByRole('dialog').getByPlaceholder(words('navFindHint'))
  await expect(search).toBeFocused()
  await expect(page.getByRole('option', { name: course.title })).toBeVisible()
  await learner.audit('the command menu')
  await page.keyboard.type('zzz')
  // What is not among their own is looked for in Explore.
  await expect(page.getByRole('option')).toHaveText([words('navFindIn', { words: 'zzz' })])
  await search.fill(course.title.slice(2).toUpperCase())
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
  // Its button does the same, and dismissing it leaves the page as it was.
  await learner.button(words('navFind')).click()
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
})
