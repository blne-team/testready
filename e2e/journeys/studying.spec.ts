import { readFile } from 'node:fs/promises'
import { answer, asked, course, lectures, study } from '../course.ts'
import { expect, test } from '../people.ts'

test('someone invited joins, studies a lecture to its end, and goes on from there on another device', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  const [first, second] = lectures
  await expect(page.getByRole('heading', { name: first!.title })).toBeVisible()
  // The lecture's own board is its picture, with nothing on it that can be used.
  await expect(page.locator('[inert] .lesson-page').first()).toBeVisible()
  await learner.audit('home before anything is studied')

  await learner.link(words('homeBegin')).click()
  await expect(learner.button(words('lessonStart'))).toBeVisible()
  await learner.audit('a lecture not started')
  await learner.button(words('lessonStart')).click()
  // The lesson waits for the learner: only an answer takes them past a question.
  await study(learner, first!.lesson, () => expect(learner.button(words('lessonNextStep'))).toBeDisabled())
  await expect(learner.link(words('lectureNext'))).toBeVisible()
  await learner.audit('a lecture studied to its end')

  await learner.open()
  await expect(page.getByRole('heading', { name: second!.title })).toBeVisible()
  await expect(page.getByRole('heading', { name: words('weekTitle') })).toBeVisible()
  await learner.audit('home after a lecture')
  await learner.link(words('homeAllLectures')).click()
  await expect(page.locator('[aria-current="step"]')).toContainText(second!.title)
  await expect(page.getByText(words('learningLectureCount', { done: 1 }, lectures.length))).toBeVisible()
  await learner.audit('a course under way')

  const { page: other, ...elsewhere } = await learner.elsewhere()
  await elsewhere.open()
  await other.getByRole('main').getByRole('button', { name: words('savedSignIn') }).click()
  await expect(other.getByRole('article').filter({ has: other.getByRole('link', { name: course.title }) })).toContainText(words('learningLectureCount', { done: 1 }, lectures.length))
})

test('a lecture left halfway opens where it was left', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.link(words('homeBegin')).click()
  await learner.button(words('lessonStart')).click()
  const place = page.getByRole('slider', { name: words('lessonTimeline') })
  for (let step = Number(await place.getAttribute('aria-valuenow')); step < 3; step++) {
    await learner.button(words('lessonNextStep')).click()
    await expect(place).toHaveAttribute('aria-valuenow', String(step + 1))
  }
  await learner.link(course.title).click()
  await learner.open()
  await learner.link(words('homeContinue')).click()
  await expect(place).toHaveAttribute('aria-valuenow', '3')
  await page.reload()
  await expect(place).toHaveAttribute('aria-valuenow', '3')
})

test('a wrong checkpoint answer waits in the learning until it is put right', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.link(words('homeBegin')).click()
  await learner.button(words('lessonStart')).click()
  await study(learner, lectures[0]!.lesson)
  await learner.button(words('lectureTakeCheckpoint')).click()
  const question = await asked(learner)
  // A phone has the nearest place above the checkpoint, and wider screens the whole way down to it.
  await expect(learner.link(lectures[0]!.title)).toBeVisible()
  if (page.viewportSize()!.width >= 640) await expect(page.getByRole('navigation', { name: words('pathHere') }).getByRole('link')).toHaveText([words('navExplore'), course.title, lectures[0]!.title])
  await answer(learner, question, false)
  await expect(page.getByRole('status').filter({ hasText: words('practiceIncorrect') })).toBeVisible()
  await learner.button(words('practiceEnd')).click()
  await page.getByRole('alertdialog').getByRole('button', { name: words('practiceEnd') }).click()
  await expect(page.getByText(words('practiceScoreOfAnswered', { correct: 0, answered: 1, total: 3 }))).toBeVisible()

  await learner.open()
  await learner.link(words('homeAllLectures')).click()
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
  await learner.audit('a course with a mistake')
  await learner.link(words('learningSeeMistakes')).click()
  await expect(page.getByText(question.prompt)).toBeVisible()
  await learner.audit('mistakes of a learning')
  await learner.button(words('learningPractiseMistakes')).click()
  await expect(page.getByText(question.prompt)).toBeVisible()
  await answer(learner, question)
  await expect(page.getByRole('status').filter({ hasText: words('practiceCorrect') })).toBeVisible()
  await learner.open()
  await learner.link(words('homeAllLectures')).click()
  await expect(page.getByText(words('learningNoMistakes'))).toBeVisible()

  // All of it is theirs to take away, their answers with it.
  await page.goto('/#/account')
  const taken = page.waitForEvent('download')
  await page.getByRole('button', { name: new RegExp(words('accountExport')) }).first().click()
  const records = (JSON.parse(await readFile(await (await taken).path(), 'utf8')) as { records: { kind: string }[] }).records
  expect(new Set(records.map(({ kind }) => kind))).toEqual(new Set(['progress', 'attempt', 'answer']))
  await learner.audit('own data')
})
