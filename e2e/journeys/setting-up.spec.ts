import { expect, test } from '../people.ts'

test('a founder sets the organization up, a setting at a time, and does not overwrite a colleague unawares', async ({ staff, accept }) => {
  const { slug, link } = await staff.found('Riverside School')
  const founder = await accept('Fay Founder', link)
  const { page, words } = founder
  const go = (section = '') => page.goto(`/#/o/${slug}/manage/settings${section && `/${section}`}`)
  const row = (title: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title }) })

  // Everything is said before anything is opened.
  await go()
  await expect(row(words('settingsJoining'))).toContainText(words('settingsJoiningInvited'))
  await expect(row(words('settingsAgentsHeading'))).toContainText(words('settingsAgentsAsPerson'))
  await expect(row(words('settingsSubjects'))).toContainText(words('settingsSubjectsNone'))
  await founder.audit('the settings')

  // What is no domain goes with the choice it was for, and keeps nothing else from being saved.
  await founder.link(words('settingsJoining')).click()
  const joining = page.getByRole('switch', { name: words('settingsJoiningLet') })
  await joining.click()
  await page.getByLabel(words('siteSignInDomains')).fill('example')
  await founder.button(words('learningSave')).click()
  await expect(page.getByText(words('siteSignInDomainInvalid', { domain: 'example' }))).toBeVisible()
  await joining.click()
  await expect(founder.button(words('learningSave'))).toBeDisabled()
  await go()

  // What the courses are about: a name twice is refused with the reason, and the order is theirs.
  await founder.link(words('settingsSubjects')).click()
  await founder.button(words('settingsSubjectAdd')).click()
  await page.keyboard.type('Science')
  await page.keyboard.press('Enter')
  await page.keyboard.type('science')
  await founder.button(words('learningSave')).click()
  await expect(page.getByText(words('settingsSubjectWrong'))).toBeVisible()
  await founder.audit('subjects with a mistake')
  await page.getByLabel(words('settingsSubjectName', { n: '2' })).fill('Languages')
  await founder.button(words('learningMoveUp', { title: 'Languages' })).click()
  await founder.button(words('learningSave')).click()
  await expect(page.getByText(words('managerSaved'))).toBeVisible()
  await expect(founder.button(words('learningSave'))).toBeDisabled()
  await go()
  await expect(row(words('settingsSubjects'))).toContainText(/Languages.*Science/)

  // Agents may prepare drafts here and no more, and the page says what that allows.
  await founder.link(words('settingsAgentsHeading')).click()
  await page.getByLabel(words('settingsAgentsMost')).selectOption({ label: words('roleAuthor') })
  await expect(page.getByRole('status')).toContainText(words('permissionContentWrite'))
  await founder.audit('what agents may do')
  // Leaving would lose it, so the page asks.
  await go('retention')
  await page.getByRole('alertdialog').getByRole('button', { name: words('commonKeepEditing') }).click()

  // A colleague, on another device, turns agents off first.
  const colleague = await founder.elsewhere()
  await colleague.page.goto(`/#/o/${slug}`)
  await colleague.page.getByRole('main').getByRole('button', { name: words('savedSignIn') }).click()
  await colleague.page.goto(`/#/o/${slug}/manage/settings/agents`)
  await colleague.page.getByRole('switch', { name: words('settingsAgentsLet') }).click()
  await colleague.button(words('learningSave')).click()
  await expect(colleague.page.getByText(words('managerSaved'))).toBeVisible()

  founder.expects(409)
  await founder.button(words('learningSave')).click()
  await expect(page.getByText(words('settingsOvertaken'))).toBeVisible()
  await expect(page.getByLabel(words('settingsAgentsMost'))).toHaveValue('author')
  await founder.audit('a setting a colleague changed first')
  await founder.button(words('learningSave')).click()
  await expect(page.getByText(words('settingsOvertaken'))).toBeHidden()
  await go()
  await expect(row(words('settingsAgentsHeading'))).toContainText(words('settingsAgentsAtMost', { role: words('roleAuthor') }))
})

test('someone who may not set the organization up does not find its settings', async ({ arrive }) => {
  const learner = await arrive('learner', 'organization')
  await expect(learner.page.getByRole('navigation').getByRole('link', { name: learner.words('settingsTitle') })).toBeHidden()
  await learner.open('/manage/settings')
  await expect(learner.page.getByRole('heading', { name: learner.words('navOrganizationSettings') })).toBeHidden()
})
