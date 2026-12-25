import { course, setQuestions } from '../course.ts'
import { expect, test } from '../people.ts'

test('someone asks for a course that is closed to them, and is let in', async ({ arrive }) => {
  const learner = await arrive('preview-visitor')
  const { page, words } = learner
  const why = 'I sit the exam in May.'
  await learner.open('/explore')
  await learner.link(course.title).click()
  await learner.button(words('askAccess')).click()
  await page.getByRole('textbox', { name: words('askWords') }).fill(why)
  await learner.audit('asking for a course')
  await learner.button(words('askSend')).click()
  await expect(learner.button(words('askWithdraw'))).toBeVisible()
  await learner.audit('a request that waits')
  // A locked set of it says the same, and asks for nothing twice.
  await learner.link(new RegExp(course.set)).filter({ hasText: words('catalogQuestionCount', setQuestions.length) }).click()
  await expect(learner.button(words('askWithdraw'))).toBeVisible()

  const lead = await arrive('content-manager')
  const { page: desk } = lead
  await lead.open('/manage/requests')
  const row = desk.getByRole('listitem').filter({ hasText: learner.name })
  await expect(row).toContainText(why)
  await lead.audit('the requests that wait')
  await row.getByRole('button', { name: words('giveRole') }).click()
  const dialog = desk.getByRole('dialog')
  // What they asked for and a learner's role are chosen already.
  await expect(dialog.getByText(course.title)).toBeVisible()
  await expect(dialog.getByRole('radio', { checked: true })).toBeVisible()
  await lead.audit('letting someone in')
  await dialog.getByRole('button', { name: words('giveRole') }).click()
  await expect(row).toBeHidden()

  await learner.open()
  await page.reload()
  await expect(page.getByRole('heading', { name: words('homeGiven') })).toBeVisible()
  await learner.link(words('homeBegin')).click()
  await expect(learner.button(words('lessonStart'))).toBeVisible()
})

test('someone is told why they are not let in, and an administrator what a role opens', async ({ arrive, staff }) => {
  const title = `Geology ${crypto.randomUUID().slice(0, 8)}`
  const { collection } = await staff.course(title)
  const learner = await arrive('learner', 'organization')
  const { page, words } = learner
  // One course is kept out of what everyone's role opens.
  await staff.open(collection, 'given')
  await learner.open('/explore')
  await page.getByRole('searchbox').fill(title)
  await learner.link(title).click()
  await learner.button(words('askAccess')).click()
  await learner.button(words('askSend')).click()
  await expect(learner.button(words('askWithdraw'))).toBeVisible()

  const admin = await arrive('administrator', 'organization')
  const { page: desk } = admin
  await admin.open('/manage/requests')
  const row = desk.getByRole('listitem').filter({ hasText: learner.name })
  await expect(row).toContainText(title)
  await row.getByRole('button', { name: words('requestDecline') }).click()
  const dialog = desk.getByRole('dialog')
  await dialog.getByRole('textbox', { name: words('requestReason') }).fill('The class is full.')
  await admin.audit('declining a request')
  await dialog.getByRole('button', { name: words('requestDecline'), exact: true }).click()
  await expect(row).toBeHidden()
  await page.reload()
  await expect(page.getByText('The class is full.')).toBeVisible()
  await expect(learner.button(words('askAccess'))).toBeHidden()
  await learner.audit('a request that was declined')

  // A learner's role across the organization says that it opens every course, and what it leaves closed.
  await admin.open(`/manage/people/${learner.member}`)
  await desk.getByRole('button', { name: words('giveRole'), exact: true }).click()
  const [opens, closed] = [words('giveOpensAll', { courses: '§' }), words('giveKeepsClosed', { courses: '§' })].map(text => text.split('§')[0]!)
  await dialog.locator('label').filter({ has: desk.getByText(words('roleLearner'), { exact: true }) }).click()
  await expect(dialog.getByRole('status')).toContainText(opens!)
  await expect(dialog.getByRole('status')).toContainText(closed!)
  await admin.audit('a role that opens every course')
})
