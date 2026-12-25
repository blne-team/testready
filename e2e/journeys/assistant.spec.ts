import { answer, course, lectures, setQuestions } from '../course.ts'
import { expect, test } from '../people.ts'
import { heard, slowly } from '../provider.ts'

const { title } = lectures[0]!

test('a learner is helped after a mistake, and goes on with the same conversation on another page', async ({ arrive }) => {
  const learner = await arrive('learner-with-tutor')
  const { page, words } = learner
  const panel = page.getByRole('dialog', { name: new RegExp(`${words('assistantCoach')}|${words('assistantGuide')}`) })
  await learner.open('/practice')
  await learner.link(new RegExp(course.set)).click()
  await learner.button(words('savedStart')).click()
  await expect(learner.button(words('assistantAskCoach'))).toBeVisible()
  await learner.audit('a question with a coach')
  await answer(learner, setQuestions[0]!, false)

  // It speaks first, in the question. Nothing is asked of them.
  const mistake = page.getByRole('region', { name: words('assistantHow') })
  await expect(mistake).toBeVisible()
  await expect(learner.button(words('practiceNextBtn'))).toBeEnabled()
  await learner.audit('after a mistake')
  await mistake.getByRole('button', { name: words('assistantGuessed') }).click()
  await expect(panel.getByText('A guess is a start.')).toBeVisible()
  await expect(mistake).toBeHidden()
  await learner.audit('talking it through')

  // Before the next answer there is only a hint.
  await panel.getByRole('button', { name: words('overlayClose') }).click()
  await expect(learner.button(words('assistantAskCoach'))).toBeFocused()
  // Going on takes a moment to save. What they begin to write meanwhile is not interrupted.
  let save = () => {}
  const held = new Promise<void>(done => { save = done })
  await page.route(/\/practice\/attempts\//, async route => { await held; await route.continue() })
  await learner.button(words('practiceNextBtn')).click()
  await learner.button(words('assistantAskCoach')).click()
  await panel.getByRole('textbox').fill('Which one is it?')
  save()
  await expect(page.getByText(setQuestions[1]!.prompt.replaceAll('*', ''), { exact: true })).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  await expect(panel.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel.getByText('Here is a hint, and no answer.')).toBeVisible()

  // On Home it is their guide, in the same conversation, which is there again after a reload.
  await learner.open()
  await expect(panel.getByText('A guess is a start.')).toBeVisible()
  await panel.getByRole('textbox').fill('What now?')
  await panel.getByRole('button', { name: words('assistantSend') }).click()
  await expect(panel.getByText('Go on with your lecture first.')).toBeVisible()
  await page.reload()
  await learner.button(words('assistantAskGuide')).click()
  await expect(panel.getByRole('button', { name: words('assistantStartNext') })).toBeVisible()
  await learner.audit('a new conversation')
  await panel.getByRole('button', { name: words('assistantPast') }).click()
  const past = page.getByRole('dialog', { name: words('assistantPast') })
  await expect(past.getByRole('listitem')).toHaveCount(1)
  // Their organization may look at copies until they say it may not, which lasts.
  const kept = past.getByRole('switch', { name: words('assistantKeep') })
  await expect(kept).toBeChecked()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/preferences') && response.ok()), kept.click()])
  await expect(kept).not.toBeChecked()
  await learner.audit('earlier conversations')
  await past.getByRole('button', { name: new RegExp(course.set) }).first().click()
  await expect(panel.getByText('Go on with your lecture first.')).toBeVisible()
})

test('a learner asks about what a lecture shows', async ({ arrive }) => {
  const learner = await arrive('learner-with-tutor')
  const { page, words } = learner
  const panel = page.getByRole('dialog', { name: words('assistantTutor') })
  await learner.open('/explore')
  await learner.link(new RegExp(course.title)).first().click()
  await learner.link(new RegExp(title)).first().click()
  await expect(page).toHaveURL(/lectures/)
  await learner.button(words('assistantAskTutor')).click()
  await expect(panel.getByRole('button', { name: words('assistantStartExplain') })).toBeVisible()
  await learner.audit('a tutor beside a lecture')
  await panel.getByRole('button', { name: words('assistantStartExplain') }).click()
  await expect(panel.getByText(title).last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()

  // Words picked on the page are what the next question is about.
  await learner.open('/explore')
  await page.getByRole('heading', { level: 1 }).selectText()
  await page.getByRole('button', { name: words('assistantAskThis') }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: words('assistantAboutOff') })).toBeVisible()
  await learner.audit('asking about picked words')
})

test('a learner shows their working, and says the next question aloud', async ({ arrive }) => {
  const learner = await arrive('learner-with-tutor')
  const { page, words } = learner
  const panel = page.getByRole('dialog', { name: words('assistantGuide') })
  const picture = panel.getByRole('img', { name: words('assistantPicture') })
  const field = panel.getByRole('textbox')
  const send = panel.getByRole('button', { name: words('assistantSend') })
  await learner.open()
  await learner.button(words('assistantAskGuide')).click()
  await expect(send).toBeDisabled()

  // A photo as a phone takes it, far larger than what is sent.
  const photo = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    ;[canvas.width, canvas.height] = [3000, 2200]
    const context = canvas.getContext('2d')!
    const noise = context.createImageData(canvas.width, canvas.height)
    for (let at = 0; at < noise.data.length; at++) noise.data[at] = at % 4 === 3 ? 255 : 200 + Math.random() * 55
    context.putImageData(noise, 0, 0)
    context.font = '200px serif'
    context.fillText('12 / 4 = 4', 300, 1100)
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!
  }), 'base64')
  const attach = async () => {
    const chooser = page.waitForEvent('filechooser')
    await panel.getByRole('button', { name: words('assistantPictureAdd') }).click()
    await (await chooser).setFiles({ name: 'working.jpg', mimeType: 'image/jpeg', buffer: photo })
    await expect(picture).toBeVisible()
  }
  await attach()
  await learner.audit('a picture to show')
  await panel.getByRole('button', { name: words('assistantPictureRemove') }).click()
  await expect(picture).toBeHidden()
  await expect(send).toBeDisabled()
  await attach()
  // On its own it asks what it is.
  const stored = page.waitForRequest(request => request.method() === 'PUT' && request.url().includes('/assistant/pictures/'))
  await send.click()
  expect((await (await stored).allHeaders())['content-length']).toMatch(/^[1-6]?\d{1,5}$/)
  await expect(panel.getByText('I see the picture you show me.')).toBeVisible()
  await expect(panel.getByText(words('assistantPictureAsk'))).toBeVisible()

  // What they say is written down for them to change, and asked only when they send it.
  await field.fill('One more:')
  await panel.getByRole('button', { name: words('assistantDictate') }).click()
  await expect(panel.getByRole('status').filter({ hasText: words('assistantListening') })).toBeVisible()
  await expect(send).toBeDisabled()
  await learner.audit('listening')
  await panel.getByRole('button', { name: words('assistantDictateStop') }).click()
  await expect(field).toHaveValue(`One more: ${heard}`)
  await send.click()
  await expect(panel.getByText('Go on with your lecture first.')).toBeVisible()

  // The picture is still there when the conversation is opened again.
  await page.reload()
  await learner.button(words('assistantAskGuide')).click()
  await panel.getByRole('button', { name: words('assistantPast') }).click()
  const past = page.getByRole('dialog', { name: words('assistantPast') })
  await past.getByRole('button', { name: words('assistantPictureAsk') }).first().click()
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0)
  await learner.audit('a conversation with a picture')
})

test('an answer goes on when the page is closed, and is there on return', async ({ arrive }) => {
  const learner = await arrive('learner-with-tutor')
  const { page, words } = learner
  const panel = page.getByRole('dialog', { name: words('assistantGuide') })
  await learner.open()
  await learner.button(words('assistantAskGuide')).click()
  await panel.getByRole('textbox').fill(slowly)
  await panel.getByRole('button', { name: words('assistantSend') }).click()
  await expect(panel.getByRole('button', { name: words('assistantStop') })).toBeVisible()
  // The question has reached the site, and its page goes.
  await expect.poll(() => page.evaluate(async () => {
    const [organization] = (await (await fetch('/api/v1/auth/session')).json()).memberships
    return (await fetch(`/api/v1/orgs/${organization.organization.id}/assistant/running`)).json()
  })).not.toBeNull()
  await page.goto('about:blank')

  await learner.open()
  await learner.button(words('assistantAskGuide')).click()
  await expect(panel.getByText(slowly)).toBeVisible()
  await expect(panel.getByRole('button', { name: words('assistantStop') })).toBeVisible()
  await learner.audit('an answer that was left')
  await expect(panel.getByText('Go on with your lecture first.')).toBeVisible({ timeout: 20_000 })
  await expect(panel.getByRole('button', { name: words('assistantSend') })).toBeVisible()
})

test('there is no assistant for someone whose role has none, nor in an exam', async ({ arrive }) => {
  const plain = await arrive('learner')
  await plain.open()
  await expect(plain.page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(plain.button(plain.words('assistantAskGuide'))).toHaveCount(0)

  const learner = await arrive('learner-with-tutor')
  await learner.open('/exams')
  await expect(learner.button(learner.words('assistantAskGuide'))).toBeVisible()
  await learner.button(learner.words('examStart')).click()
  await learner.page.getByRole('alertdialog').getByRole('button', { name: learner.words('examStart') }).click()
  await expect(learner.page.getByRole('timer')).toBeVisible()
  await expect(learner.button(learner.words('assistantAskCoach'))).toHaveCount(0)
})
