import { course, lectures } from '../course.ts'
import { expect, test } from '../people.ts'
import { wordsOf } from '../words.ts'

test('someone given nothing is welcomed, and finds what there is, closed to them', async ({ arrive }) => {
  const person = await arrive()
  const { page, words } = person
  await expect(page.getByRole('heading', { name: words('homeWelcome', { name: person.name }) })).toBeVisible()
  await person.audit('home of someone given nothing')
  await expect(page.getByText(course.title)).toBeHidden()
  await person.open('/explore')
  const card = page.getByRole('article').filter({ has: page.getByRole('link', { name: course.title }) })
  await expect(card).toContainText(words('courseLocked'))
  await person.link(course.title).click()
  await expect(page.getByText(words('courseLockedNote'))).toBeVisible()
  await expect(person.button(words('askAccess'))).toBeVisible()
  await person.open('/manage/groups')
  await expect(page.getByText(words('pageDenied'))).toBeVisible()
  await person.audit('a page they may not open')
})

test('a role opens the course, and taking it away closes the course at once', async ({ arrive, staff }) => {
  const person = await arrive()
  const { page, words } = person
  await staff.give(person.member, 'learner')
  await page.reload()
  await expect(page.getByRole('heading', { name: lectures[0]!.title })).toBeVisible()
  await person.link(words('homeAllLectures')).click()
  await expect(page.getByRole('heading', { name: course.title, level: 1 })).toBeVisible()
  await staff.take(person.member, 'learner')
  await page.reload()
  // It stays there to know of, as every course is to everyone, and to ask for.
  await expect(page.getByText(words('courseLockedNote'))).toBeVisible()
  await expect(person.button(words('askAccess'))).toBeVisible()
})

test('a suspended member is told so, and comes back to what they had', async ({ arrive, staff }) => {
  const person = await arrive('learner')
  const { page, words } = person
  await expect(person.link(words('homeBegin'))).toBeVisible()
  // Home has all it asks for, down to its pictures, which it would be refused from then on.
  await person.settled()
  await staff.suspend(person.member, true)
  await page.reload()
  await expect(page.getByText(words('organizationSuspended'))).toBeVisible()
  await person.audit('a suspended membership')
  // Their own data stays theirs to take away.
  await page.goto('/#/account')
  const taken = page.waitForEvent('download')
  await person.button(new RegExp(words('accountExport'))).first().click()
  expect((await taken).suggestedFilename()).toMatch(/\.json$/)
  await person.open()
  await expect(page.getByText(words('organizationSuspended'))).toBeVisible()
  await staff.suspend(person.member, false)
  await page.reload()
  await expect(person.link(words('homeBegin'))).toBeVisible()
})

test('a page opened signed out asks to sign in, and is there afterwards', async ({ arrive }) => {
  const person = await arrive('learner')
  const { page, words } = person
  await expect(person.link(words('homeBegin'))).toBeVisible()
  await person.button(`${person.name} · ${words('accountTitle')}`).click()
  await page.getByRole('menuitem', { name: words('savedSignOut') }).click()
  await expect(page).toHaveURL(/#\/$/)
  await person.open('/practice')
  // The start page signs in too: this is the page's own request.
  await expect(page.getByText(words('workspaceSignInRequired'))).toBeVisible()
  await person.audit('signed out')
  await page.getByRole('main').getByRole('button', { name: words('savedSignIn') }).click()
  await expect(person.link(new RegExp(course.set))).toBeVisible()
})

test('someone signed in opens an invitation to another organization, which knows them and still holds its link', async ({ arrive, staff }) => {
  const person = await arrive('learner')
  const { page, words } = person
  const { link } = await staff.found('Elsewhere')
  // Who is signed in is known only once the invitation is there.
  const asked = Promise.withResolvers<void>()
  await page.goto('about:blank')
  await page.route('**/api/v1/auth/session', async route => {
    await asked.promise
    await route.continue()
  })
  await page.goto(link)
  await expect(person.button(words('joinCreatePasskey'))).toBeVisible()
  await expect(page.getByRole('heading', { name: words('joinInvitationTitle', { organization: 'Elsewhere' }) })).toBeVisible()
  asked.resolve()
  await expect(page.getByText(words('joinSignedInAs', { name: person.name }))).toBeVisible()
  await expect(person.button(words('joinCreatePasskey'))).toBeEnabled()
  await expect(page.getByText(words('joinLinkInvalid'))).toBeHidden()
  await person.audit('an invitation for someone signed in')
})

test('someone in two organizations sees which one they are in, and that the other is closed to them', async ({ arrive }) => {
  const person = await arrive('learner')
  const { page, words } = person
  let name = ''
  await page.route('**/api/v1/auth/session', async route => {
    const response = await route.fetch()
    const session = await response.json()
    name = session.memberships[0].organization.name
    session.memberships.push({ organization: { id: crypto.randomUUID(), slug: 'evening-school', name: 'Evening School' }, status: 'suspended' })
    await route.fulfill({ response, json: session })
  })
  await page.reload()
  await expect(person.link(words('homeBegin'))).toBeVisible()
  await expect(page).toHaveTitle(`${name} · ${words('appName')}`)
  await person.audit('home of someone in two organizations')
  await person.button(name).click()
  const other = page.getByRole('menuitem', { name: 'Evening School' })
  await expect(other).toContainText(words('organizationSuspendedBadge'))
  await other.click()
  await expect(page.getByText(words('organizationSuspended'))).toBeVisible()
  await expect(page).toHaveTitle(new RegExp(`^${words('appName')}`))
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

test('someone changes the language in their account menu, and it stays on their device', async ({ arrive }) => {
  const person = await arrive('learner')
  const { page, words } = person
  const french = await wordsOf('fr')
  await person.button(`${person.name} · ${words('accountTitle')}`).click()
  await page.getByRole('menuitem', { name: words('settingsLanguage') }).press('Enter')
  await expect(page.getByRole('menuitemradio')).not.toHaveCount(0)
  await page.getByRole('menuitemradio', { name: 'Français' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await page.reload()
  await expect(person.link(french('homeBegin'))).toBeVisible()
})
