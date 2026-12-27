import { course, lectures } from '../course.ts'
import { expect, Staff, test, type Person } from '../people.ts'
import { origin } from '../site.ts'

const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`
const permission = ({ page, words }: Person, key: 'permissionPracticeView' | 'permissionPracticeSubmit' | 'permissionPracticeAnswers' | 'permissionLearningView') =>
  page.getByRole('switch', { name: new RegExp(`^${words(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })

test('an administrator makes a role, gives it to a group and invites someone into it, who may do just that', async ({ arrive, accept, staff }) => {
  test.setTimeout(120_000)
  const admin = await arrive('administrator', 'organization')
  const { page, words } = admin
  const [role, group, invited] = [unique('Quiz taker'), unique('Evening class'), unique('Noor')]

  // The role: what a permission needs comes with it, and goes with it.
  await admin.open('/manage/roles')
  await admin.link(words('roleNew')).click()
  await page.getByLabel(words('roleName')).fill(role)
  await permission(admin, 'permissionPracticeAnswers').click()
  await expect(permission(admin, 'permissionPracticeView')).toBeChecked()
  await permission(admin, 'permissionPracticeView').click()
  await expect(permission(admin, 'permissionPracticeAnswers')).not.toBeChecked()
  await expect(admin.button(words('roleCreate'))).toBeDisabled()
  await permission(admin, 'permissionPracticeSubmit').click()
  await admin.audit('a role being made')
  await admin.button(words('roleCreate')).click()
  await expect(admin.button(words('roleDelete'))).toBeVisible()

  // The group that gives it, in the course alone.
  await admin.open('/manage/groups')
  await admin.button(words('managerNewGroup')).click()
  await page.getByLabel(words('managerGroupName')).fill(group)
  await admin.button(words('managerCreateGroup')).click()
  await expect(page.getByText(words('groupRolesNone'))).toBeVisible()
  await admin.button(words('giveRole')).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(words('giveWhere')).selectOption({ label: course.title })
  await dialog.getByRole('radio', { name: new RegExp(role) }).click()
  await expect(dialog.getByRole('status')).toContainText(words('permissionPracticeSubmit'))
  await admin.audit('a role about to be given')
  await dialog.getByRole('button', { name: words('giveRole') }).click()
  await expect(admin.button(words('roleTakeNamed', { role }))).toBeVisible()
  await admin.audit('a group')

  // The person, who joins that group.
  await admin.open('/manage/people')
  await admin.button(words('managerInvite')).click()
  await dialog.getByLabel(words('managerAccountName')).fill(invited)
  await page.keyboard.press('Enter')
  await dialog.getByRole('checkbox', { name: group }).click()
  await admin.audit('an invitation')
  await dialog.getByRole('button', { name: words('managerInviteSubmit') }).click()
  const link = await dialog.getByLabel(words('managerLinkLabel')).inputValue()
  expect(link.startsWith(`${origin}/#/join/`)).toBe(true)

  const guest = await accept(invited, link)
  await guest.open('/practice')
  await expect(guest.link(new RegExp(course.set))).toBeVisible()
  // The group gave them the course, whose lectures they may know of and not open.
  await guest.open()
  await expect(guest.page.getByRole('article')).toContainText([course.title])
  await expect(guest.page.getByText(words('homeGivenBy', { group }))).toBeVisible()
  // The courses other journeys make are there to find too, so this keeps to its own.
  const itsLectures = `/explore?kind=lectures&course=${staff.collection}`
  await guest.open(itsLectures)
  const locked = guest.page.getByRole('img', { name: words('courseLocked') })
  await expect(locked).toHaveCount(lectures.length)
  await guest.open('/manage/roles')
  await expect(guest.page.getByText(words('pageDenied'))).toBeVisible()

  // Changing the role changes it for whoever holds it. One in use is not deleted.
  await dialog.getByRole('button', { name: words('commonDone') }).click()
  await admin.open('/manage/roles')
  await admin.link(new RegExp(role)).click()
  await expect(page.getByLabel(words('roleName'))).toHaveValue(role)
  await expect(admin.button(words('roleDelete'))).toBeHidden()
  await permission(admin, 'permissionLearningView').click()
  await expect(page.getByText(words('roleChangesAll'))).toBeVisible()
  await admin.button(words('roleSave')).click()
  await expect(admin.button(words('roleSave'))).toBeDisabled()
  await guest.open(itsLectures)
  await guest.page.reload()
  await expect(guest.link(lectures[0]!.title)).toBeVisible()
  await expect(locked).toHaveCount(0)
})

test('a built-in role is read as it is, and made into one of their own to change', async ({ arrive }) => {
  const admin = await arrive('administrator', 'organization')
  const { page, words } = admin
  await admin.open('/manage/roles')
  await expect(admin.link(new RegExp(`^${words('roleAuthor')}`))).toBeVisible()
  await admin.audit('roles')
  await page.getByRole('link').filter({ has: page.getByText(words('roleLearner'), { exact: true }) }).click()
  await expect(permission(admin, 'permissionLearningView')).toBeChecked()
  await expect(permission(admin, 'permissionLearningView')).toBeDisabled()
  await admin.audit('a built-in role')
  await admin.link(words('roleCopy')).click()
  await page.getByLabel(words('roleName')).fill(unique('Learner'))
  await expect(permission(admin, 'permissionLearningView')).toBeChecked()
  await admin.button(words('roleCreate')).click()
  await admin.button(words('roleDelete')).click()
  await page.getByRole('alertdialog').getByRole('button', { name: words('roleDelete') }).click()
  await expect(page).toHaveURL(/manage\/roles\/?$/)
})

test('a person is found, given a role until a day, and what is done to them can be taken back', async ({ arrive }) => {
  const admin = await arrive('administrator', 'organization')
  const person = await arrive()
  const { page, words } = admin
  await admin.open('/manage/people')
  await page.getByRole('searchbox', { name: words('peopleSearch') }).fill(person.name)
  await admin.link(new RegExp(person.name)).click()
  // What everyone here has is all they have.
  await expect(page.getByText(words('reachEveryone'))).toBeVisible()
  await admin.button(words('giveRole')).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('label').filter({ has: page.getByText(words('roleLearner'), { exact: true }) }).click()
  await dialog.getByLabel(words('giveUntil')).fill('2099-06-30')
  // Another place offers the role too, and says as before until when it is given.
  await dialog.getByLabel(words('giveWhere')).selectOption({ label: course.title })
  await expect(dialog.getByLabel(words('giveUntil'))).toHaveValue('2099-06-30')
  await dialog.getByRole('button', { name: words('giveRole') }).click()
  const take = admin.button(words('roleTakeNamed', { role: words('roleLearner') }))
  await expect(take).toBeVisible()
  await expect(page.getByText(/2099/)).toBeVisible()
  await admin.audit('a person')
  await person.open('/explore')
  await person.page.reload()
  await expect(person.link(course.title)).toBeVisible()

  await take.click()
  await expect(take).toBeHidden()
  await admin.button(words('commonUndo')).click()
  await expect(take).toBeVisible()

  await page.getByRole('button', { name: words('personSuspend'), exact: true }).click()
  await dialog.getByRole('button', { name: words('personSuspend') }).click()
  await expect(admin.button(words('personReactivate'))).toBeVisible()
  await person.page.reload()
  await expect(person.page.getByText(words('organizationSuspended'))).toBeVisible()
  await admin.button(words('personReactivate')).click()
  await dialog.getByRole('button', { name: words('personReactivate') }).click()
  await expect(page.getByRole('button', { name: words('personSuspend'), exact: true })).toBeVisible()
  await person.page.reload()
  await expect(person.link(course.title)).toBeVisible()
})

test('a founder sees what everyone in a new organization has, takes it away and gives it back', async ({ staff, accept }) => {
  test.setTimeout(120_000)
  const { slug, link } = await staff.found('Hillside School')
  const founder = await accept('Fay Founder', link)
  const { page, words } = founder
  const school = await Staff.open(page.request, slug)
  const title = unique('Astronomy')
  await school.course(title)
  const newcomer = await accept('Nico Newcomer', (await school.invite('Nico Newcomer')).link.url)
  const explore = () => newcomer.page.goto(`/#/o/${slug}/explore`)
  const card = newcomer.page.getByRole('article').filter({ has: newcomer.page.getByRole('link', { name: title }) })
  await explore()
  await expect(card).toContainText(words('courseLocked'))

  await page.goto(`/#/o/${slug}/manage/groups`)
  await founder.link(words('everyone')).click()
  await expect(page.getByText(words('everyoneIntro'))).toBeVisible()
  const take = founder.button(words('roleTakeNamed', { role: words('rolePreviewVisitor') }))
  await expect(take).toBeVisible()
  await founder.audit('what everyone has')
  await take.click()
  await expect(page.getByText(words('everyoneNone'))).toBeVisible()
  await newcomer.page.reload()
  await expect(newcomer.page.getByText(words('pageDenied'))).toBeVisible()

  // Learners' roles alone are offered: whoever joins has them too.
  await founder.button(words('giveRole')).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: words('giveEveryone') })).toBeVisible()
  const role = (name: string) => dialog.locator('label').filter({ has: page.getByText(name, { exact: true }) })
  await expect(role(words('roleLearner'))).toBeVisible()
  await expect(role(words('roleAuthor'))).toHaveCount(0)
  await role(words('rolePreviewVisitor')).click()
  await founder.audit('a role for everyone')
  await dialog.getByRole('button', { name: words('giveRole') }).click()
  await expect(take).toBeVisible()
  await newcomer.page.reload()
  await expect(card).toContainText(words('courseLocked'))
})
