import type { MaterialPassage } from '@testready/shared'
import { Agent } from '../agent.ts'
import { expect, test } from '../people.ts'

test('someone lets their agent into one course, checks what it cites, lets it do more, and ends it', async ({ arrive, staff, request }) => {
  const title = `Optics ${crypto.randomUUID().slice(0, 8)}`
  const { collection } = await staff.course(title)
  const handout = await staff.handout(collection, `${title} handout`, ['Light travels straight', 'A prism splits white light'])
  const other = `Acoustics ${crypto.randomUUID().slice(0, 8)}`
  await staff.handout((await staff.course(other)).collection, `${other} handout`, ['A prism of glass rings when struck'])
  const learner = await arrive('learner', 'organization')
  const { page, words } = learner
  const name = `Study helper ${title}`

  // The agent asks; they see who it is and what it may do, and may still say no.
  const agent = await Agent.named(request, name)
  await page.goto(agent.link)
  await expect(page.getByText(name)).toBeVisible()
  await expect(page.getByText('agent.example')).toBeVisible()
  await learner.audit('an agent that asks to connect')
  expect(await agent.answered(page, () => learner.button(words('agentConnectDeny')).click())).toBe(false)

  // Nothing is chosen for them. They let it into one course, as the learner they are there.
  await page.goto(agent.link)
  await expect(learner.button(words('agentConnectAllow'))).toBeDisabled()
  await page.getByRole('radio', { name: words('agentAccessChosen') }).click()
  await page.getByLabel(words('giveWhere'), { exact: true }).selectOption({ label: title })
  await page.getByRole('radio', { name: words('roleLearner'), exact: false }).first().click()
  await learner.audit('choosing what an agent may do')
  await learner.button(words('agentAccessAdd')).click()
  await expect(page.getByText(title, { exact: true })).toBeVisible()
  expect(await agent.answered(page, () => learner.button(words('agentConnectAllow')).click())).toBe(true)

  // It answers from their materials, and what it cites opens at the place.
  const search = () => agent.use<{ passages: (MaterialPassage & { url: string })[] }>('search_materials', { question: 'What does a prism do?' })
  const found = await search()
  if (typeof found === 'number') throw new Error(`The agent was refused: ${found}`)
  expect(found.passages.map(({ text }) => text)).toEqual(['A prism splits white light'])
  await page.goto(found.passages[0]!.url)
  await expect(page.getByRole('heading', { name: `${title} handout`, level: 1 })).toBeVisible()
  await expect(page.getByText(words('boardPagePosition', { n: 2, total: 2 }))).toBeVisible()

  // Closed to the person, it is closed to their agent.
  await staff.open(handout, 'given')
  expect(await search()).toEqual({ passages: [] })

  // Their settings say what it may do, where they change it or end it, at once.
  await page.goto('/#/account')
  const listed = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) })
  await expect(listed).toBeVisible()
  await learner.audit('settings with an agent')
  await expect(listed.getByText(title, { exact: true })).toBeVisible()

  // Let do all they may, it finds the other course's too.
  await listed.getByRole('button', { name: words('agentAccessChange') }).click()
  await page.getByRole('dialog').getByRole('radio', { name: words('agentAccessAll') }).click()
  await learner.audit('changing what an agent may do')
  await page.getByRole('dialog').getByRole('button', { name: words('learningSave') }).click()
  await expect(listed.getByText(words('agentAccessAll'))).toBeVisible()
  const more = await search()
  if (typeof more === 'number') throw new Error(`The agent was refused: ${more}`)
  expect(more.passages.map(({ text }) => text)).toContain('A prism of glass rings when struck')

  await listed.getByRole('button', { name: words('settingsAgentDisconnect') }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: words('settingsAgentDisconnect') }).click()
  await expect(page.getByText(words('settingsAgentDisconnected'))).toBeVisible()
  await expect(listed).toBeHidden()
  expect(await search()).toBe(401)
})
