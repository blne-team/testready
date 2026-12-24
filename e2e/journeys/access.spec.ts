import { course, lectures } from '../course.ts'
import { expect, test } from '../people.ts'

test('someone with no role is welcomed, and finds nothing they cannot open', async ({ arrive }) => {
  const person = await arrive()
  const { page, words } = person
  await expect(page.getByRole('heading', { name: words('homeWelcome', { name: person.name }) })).toBeVisible()
  await person.audit('home of someone with no role')
  await expect(page.getByText(course.learning)).toBeHidden()
  for (const path of ['/learnings', '/practice', '/exams']) {
    await person.open(path)
    await expect(page.getByText(words('pageDenied'))).toBeVisible()
  }
  await person.audit('a page they may not open')
})

test('a role opens the course, and taking it away closes the course at once', async ({ arrive, staff }) => {
  const person = await arrive()
  const { page, words } = person
  await staff.give(person.member, 'learner')
  await page.reload()
  await expect(page.getByRole('heading', { name: lectures[0]!.title })).toBeVisible()
  await person.link(words('homeAllLectures')).click()
  await expect(page.getByRole('heading', { name: course.learning })).toBeVisible()
  await staff.take(person.member, 'learner')
  person.expects(403, 404)
  await page.reload()
  await expect(page.getByRole('heading', { name: course.learning })).toBeHidden()
  await expect(page.getByText(words('pageDenied'))).toBeVisible()
})

test('a suspended member is told so, and comes back to what they had', async ({ arrive, staff }) => {
  const person = await arrive('learner')
  const { page, words } = person
  await expect(person.link(words('homeBegin'))).toBeVisible()
  await staff.suspend(person.member, true)
  await page.reload()
  await expect(page.getByText(words('organizationSuspended'))).toBeVisible()
  await person.audit('a suspended membership')
  await staff.suspend(person.member, false)
  await page.reload()
  await expect(person.link(words('homeBegin'))).toBeVisible()
})

test('a page opened signed out asks to sign in, and is there afterwards', async ({ arrive }) => {
  const person = await arrive('learner')
  const { page, words } = person
  await person.button(`${person.name} · ${words('accountTitle')}`).click()
  await page.getByRole('menuitem', { name: words('savedSignOut') }).click()
  await person.open('/practice')
  await expect(page.getByRole('main').getByRole('button', { name: words('savedSignIn') })).toBeVisible()
  await person.audit('signed out')
  await page.getByRole('main').getByRole('button', { name: words('savedSignIn') }).click()
  await expect(person.link(new RegExp(course.set))).toBeVisible()
})

test('a stranger with a spent link, or another organization’s address, learns nothing', async ({ stranger, arrive, staff, expected }) => {
  for (const status of [400, 404, 409]) expected.add(status)
  const { page, words } = await stranger()
  await page.goto('/#/join/nothing-was-ever-sent')
  await expect(page.getByText(words('joinLinkInvalid'))).toBeVisible()
  const { member } = await staff.invite('Someone else')
  expect(member.status).toBe('invited')
  const person = await arrive('learner')
  await person.page.goto('/#/o/elsewhere')
  await expect(person.page.getByText(words('organizationNotMember'))).toBeVisible()
  await person.audit('an organization they do not belong to')
})
