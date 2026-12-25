import type { MaterialPassage } from '@testready/shared'
import { Agent } from '../agent.ts'
import { expect, test } from '../people.ts'

test('someone lets their agent search their study materials, checks what it cites, and ends it', async ({ arrive, staff, request }) => {
  const title = `Optics ${crypto.randomUUID().slice(0, 8)}`
  const { collection } = await staff.course(title)
  const handout = await staff.handout(collection, `${title} handout`, ['Light travels straight', 'A prism splits white light'])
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

  await page.goto(agent.link)
  expect(await agent.answered(page, () => learner.button(words('agentConnectAllow')).click())).toBe(true)

  // It answers from their materials, and what it cites opens at the place.
  const search = () => agent.use<{ passages: (MaterialPassage & { url: string })[] }>('search_materials', { question: 'What does a prism do?', courseId: collection })
  const found = await search()
  if (typeof found === 'number') throw new Error(`The agent was refused: ${found}`)
  expect(found.passages.map(({ text }) => text)).toEqual(['A prism splits white light'])
  await page.goto(found.passages[0]!.url)
  await expect(page.getByRole('heading', { name: `${title} handout`, level: 1 })).toBeVisible()
  await expect(page.getByText(words('boardPagePosition', { n: 2, total: 2 }))).toBeVisible()

  // Closed to the person, it is closed to their agent.
  await staff.open(handout, 'given')
  expect(await search()).toEqual({ passages: [] })

  // They end it in their settings, and it is out at once.
  await page.goto('/#/account')
  const listed = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) })
  await expect(listed).toBeVisible()
  await learner.audit('settings with an agent')
  await listed.getByRole('button').click()
  await page.getByRole('alertdialog').getByRole('button', { name: words('settingsAgentDisconnect') }).click()
  await expect(page.getByText(words('settingsAgentDisconnected'))).toBeVisible()
  await expect(listed).toBeHidden()
  expect(await search()).toBe(401)
})
