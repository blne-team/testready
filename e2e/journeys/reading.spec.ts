import { course } from '../course.ts'
import { expect, test } from '../people.ts'

test('someone reads the study materials of their course', async ({ arrive, staff }) => {
  const title = `Optics ${crypto.randomUUID().slice(0, 8)}`
  const { collection } = await staff.course(title)
  const handout = await staff.handout(collection, `${title} handout`, ['Light travels straight', 'A lens bends it'])
  const learner = await arrive('learner')
  await staff.give(learner.member, 'learner', collection)
  const { page, words } = learner

  // A guide that is text alone.
  await learner.link(words('homeAllLectures')).click()
  await learner.link(new RegExp(course.material.title)).click()
  await expect(page.getByRole('heading', { name: course.material.title, level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: course.material.sections[0]!.locator })).toBeVisible()
  await learner.audit('a material that is text')

  // One with its original, which turns page by page.
  await learner.open('/explore?kind=materials')
  await expect(page.getByRole('group', { name: words('exploreKind') }).getByRole('button', { name: words('materialLibrary') })).toBeInViewport({ ratio: 0.9 })
  await learner.link(new RegExp(`${title} handout`)).click()
  await expect(page.locator('canvas').first()).toBeVisible()
  await expect(page.getByText(words('boardPagePosition', { n: 1, total: 2 }))).toBeVisible()
  await learner.audit('a material with its original')
  await learner.button(words('boardNextPage')).click()
  await expect(page.getByText(words('boardPagePosition', { n: 2, total: 2 }))).toBeVisible()

  // Kept to the people given it, it says so and can be asked for.
  await staff.open(handout, 'given')
  learner.expects(404)
  await page.reload()
  await expect(learner.button(words('askAccess'))).toBeVisible()
  await expect(page.getByText('Light travels straight')).toBeHidden()
  await learner.audit('a material that does not open')
})
