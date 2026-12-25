import { course, lectures } from '../course.ts'
import { expect, test } from '../people.ts'

test('someone finds a course in Explore, keeps it on their Home, and changes their mind', async ({ arrive, staff }) => {
  const title = `Algebra ${crypto.randomUUID().slice(0, 8)}`
  await staff.course(title)
  const learner = await arrive('learner', 'organization')
  const { page, words } = learner
  // Everything is open to them and nothing was given to them, so they choose.
  await expect(page.getByText(words('homeChoose'))).toBeVisible()
  await learner.audit('home of someone who has yet to choose')
  await learner.open('/practice')
  await expect(learner.link(words('exploreMore'))).toBeVisible()
  await expect(learner.link(new RegExp(course.set))).toBeHidden()
  await learner.open()
  await learner.link(new RegExp(`^${course.subject}`)).click()
  const card = (name: string) => page.getByRole('article').filter({ has: page.getByRole('link', { name }) })
  await expect(card(course.title)).toBeVisible()
  await expect(card(title)).toBeHidden()
  await learner.audit('a subject in Explore')
  await card(course.title).getByRole('button').click()
  await expect(page.getByText(words('courseAdded', { title: course.title }))).toBeVisible()
  await expect(card(course.title).getByRole('button')).toHaveText(new RegExp(words('courseOnHome')))

  // Pages that were read are there at once when they go back to them, and ask for nothing.
  await learner.link(course.title).click()
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  const requests: string[] = []
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(`${request.method()} ${request.url()}`) })
  await page.goBack()
  await expect(card(course.title)).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
  expect(requests).toEqual([])

  await learner.open()
  await expect(page.getByRole('heading', { name: words('homeCourses') })).toBeVisible()
  await expect(page.getByRole('heading', { name: lectures[0]!.title })).toBeVisible()
  await learner.open('/practice')
  await expect(learner.link(new RegExp(course.set))).toBeVisible()
  await learner.open()
  await card(course.title).getByRole('button').click()
  await expect(page.getByText(words('homeChoose'))).toBeVisible()
  await learner.button(words('commonUndo')).click()
  await expect(card(course.title)).toBeVisible()

  // What they look for is in the address, and going back finds it again.
  await learner.open('/explore')
  await page.getByRole('searchbox').fill(title.toUpperCase())
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByRole('group', { name: words('exploreKind') }).getByRole('button', { name: words('savedPracticeTitle') }).click()
  await learner.link(new RegExp(title)).click()
  await expect(learner.button(words('savedStart'))).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('searchbox')).toHaveValue(title.toUpperCase())
  await learner.audit('practice sets in Explore')
  await page.getByRole('searchbox').fill('zzz')
  await expect(page.getByText(words('exploreNone'))).toBeVisible()
  await learner.audit('nothing found')
  await learner.button(words('exploreClear')).click()
  await expect(card(title)).toBeVisible()
})

test('someone is shown what a course would open to them, and how to get in', async ({ arrive, staff }) => {
  const title = `Botany ${crypto.randomUUID().slice(0, 8)}`
  const { collection, set } = await staff.course(title)
  const visitor = await arrive('preview-visitor')
  const { page, words } = visitor
  await staff.give(visitor.member, 'preview-visitor', collection)
  await staff.open(set, 'free')
  await visitor.open('/explore')
  await page.reload()
  const card = (name: string) => page.getByRole('article').filter({ has: page.getByRole('link', { name }) })
  await expect(card(title)).toContainText(words('coursePart'))
  await expect(card(course.title)).toContainText(words('courseLocked'))
  await expect(card(course.title).getByRole('button')).toHaveCount(0)
  await visitor.audit('courses that open in part or not at all')
  await visitor.link(course.title).click()
  await expect(page.getByText(words('courseLockedNote'))).toBeVisible()
  await visitor.audit('a course that does not open')
  await visitor.open('/explore')
  await visitor.link(title).click()
  await expect(page.getByText(words('coursePartNote'))).toBeVisible()
  await visitor.link(new RegExp(title)).last().click()
  await expect(visitor.button(words('savedStart'))).toBeVisible()
})
