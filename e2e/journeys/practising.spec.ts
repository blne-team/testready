import { answer, asked, course, setQuestions } from '../course.ts'
import { expect, test } from '../people.ts'

test('a learner practises a set, learns from a mistake and clears it', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.open('/practice')
  await expect(learner.link(new RegExp(course.set))).toBeVisible()
  await learner.audit('practice sets')
  await learner.link(new RegExp(course.set)).click()
  await expect(learner.button(words('savedStart'))).toBeVisible()
  await learner.audit('a practice set')
  await learner.button(words('savedStart')).click()

  for (const [index, question] of setQuestions.entries()) {
    await expect(page.getByText(words('savedProgress', { position: index + 1, total: setQuestions.length }))).toBeVisible()
    if (!index) await learner.audit('a question')
    await answer(learner, question, index > 0)
    await expect(page.getByRole('status').filter({ hasText: words(index ? 'practiceCorrect' : 'practiceIncorrect') })).toBeVisible()
    // A wrong answer is told apart from the right one, and why.
    if (!index) await expect(page.getByText(words('practiceReviewExplanation'))).toBeVisible()
    if (!index) await learner.audit('a question answered wrongly')
    if (index < setQuestions.length - 1) await learner.button(words('practiceNextBtn')).click()
  }
  // With every question answered there is nothing to ask about before the results.
  await learner.button(words('practiceSeeResults')).click()
  await expect(page.getByText(words('savedScore', { correct: 2, total: 3 }))).toBeVisible()
  await expect(page.getByText(words('practiceMistakesWait', 1))).toBeVisible()
  await learner.audit('results')

  await learner.open()
  await learner.button(new RegExp(words('homeMistakes', 1))).click()
  await expect(page.getByText(setQuestions[0]!.prompt)).toBeVisible()
  await answer(learner, setQuestions[0]!)
  await expect(page.getByRole('status').filter({ hasText: words('practiceCorrect') })).toBeVisible()
  await learner.button(words('practiceSeeResults')).click()
  await expect(page.getByText(words('practiceAllRight'))).toBeVisible()
  await learner.open()
  await expect(learner.link(words('homeAllLectures'))).toBeVisible()
  await expect(page.getByText(words('homeMistakes', 1))).toBeHidden()
})

test('an exam keeps its clock through a reload and says nothing of the answers until it is over', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.open('/exams')
  await learner.button(words('examStart')).click()
  await learner.audit('an exam about to start')
  await page.getByRole('alertdialog').getByRole('button', { name: words('examStart') }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await learner.audit('an exam under way')
  const first = await asked(learner)
  // They change their mind while the first pick is still on its way.
  const arrived = Promise.withResolvers<void>()
  await page.route('**/practice/attempts/*', async route => {
    await arrived.promise
    await route.continue()
  }, { times: 1 })
  if (first.interaction.options) await answer(learner, first)
  await answer(learner, first, false)
  arrived.resolve()
  await expect(page.getByRole('progressbar', { name: words('savedAnswered', { answered: 1, total: 2 }) })).toBeAttached()
  await expect(learner.button(words('practiceNextBtn'))).toBeEnabled()
  await expect(page.getByText(words('practiceIncorrect'))).toBeHidden()
  await page.reload()
  await expect(page.getByRole('timer')).toBeVisible()
  // The last answer was kept, and may still be changed.
  if (first.interaction.options) await expect(page.locator('[data-state="on"]').filter({ hasText: first.interaction.options.find(option => !option.correct)!.text })).toBeVisible()
  await answer(learner, first)
  await learner.button(words('practiceNextBtn')).click()
  await expect(page.getByText(words('savedProgress', { position: 2, total: 2 }))).toBeVisible()
  await answer(learner, await asked(learner))
  await expect(page.getByRole('progressbar', { name: words('savedAnswered', { answered: 2, total: 2 }) })).toBeAttached()
  await learner.button(words('examSubmit')).click()
  await page.getByRole('alertdialog').getByRole('button', { name: words('examSubmit') }).click()
  await expect(page.getByRole('timer')).toBeHidden()
  await expect(page.getByText(words('examPassed')).first()).toBeVisible()
  await learner.audit('an exam passed')
  await learner.open('/records')
  await expect(page.getByText(course.exam)).toBeVisible()
  await learner.audit('records')
})
