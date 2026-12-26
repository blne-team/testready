import { pdf } from '../pdf.ts'
import { expect, test } from '../people.ts'

test('a teacher starts a course, has a lecture drafted, takes a draft back, and opens the course', async ({ arrive }) => {
  const teacher = await arrive('content-manager', 'organization')
  const { page, words } = teacher
  const panel = page.getByRole('dialog', { name: words('assistantGuide') })
  await teacher.open('/teach')
  await teacher.button(words('teachNewCourse')).click()
  const making = page.getByRole('dialog', { name: words('teachNewCourse') })
  const title = `Safety ${Date.now()}`
  await making.getByLabel(words('itemName')).fill(title)
  await making.getByLabel(words('teachCourseSummary')).fill('What to do before help comes.')
  await teacher.audit('starting a course')
  await making.getByRole('button', { name: words('commonCreate') }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await teacher.audit('a course being prepared')

  // The assistant does the work where they are, and says what it did.
  const ask = async (question: string) => {
    await panel.getByRole('textbox').fill(question)
    await panel.getByRole('button', { name: words('assistantSend') }).click()
  }
  await teacher.button(words('assistantAskGuide')).click()
  await ask('Draft a path on fire safety.')
  await expect(panel.getByText('I drafted one lecture. It still needs questions.')).toBeVisible()
  await expect(panel.getByRole('list', { name: words('assistantChanges') }).getByRole('listitem')).toHaveCount(3)
  await expect(page.getByRole('main').getByRole('link', { name: /Fire safety/ })).toBeVisible()
  await teacher.audit('what the assistant made')

  // Opening the course is theirs to do.
  await ask('Open this course to learners.')
  const press = panel.getByRole('button', { name: `${words('changePress')} · ${title}` })
  await expect(press).toBeVisible()
  await expect(page.getByRole('main').getByText(words('managerDraft')).first()).toBeVisible()
  await teacher.audit('what the assistant proposes')
  await press.click()
  await expect(press).toBeHidden()
  await expect(teacher.button(words('teachCloseCourse'))).toBeVisible()

  // The lecture is there to look at, and to take back.
  await panel.getByRole('link', { name: 'What a fire needs' }).click()
  await expect(page).toHaveURL(/teach\/lectures/)
  await expect(page.getByRole('main').getByText('What a fire needs').first()).toBeVisible()
  // It saw its page as learners do, and corrected a word of it. The storyboard draws a step as one scrolls to it.
  await page.getByRole('main').getByRole('listitem').filter({ hasText: 'Take one away, and it goes out.' }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('main').getByText('Heat, fuel and oxygen.').first()).toBeVisible()
  await teacher.audit('a drafted lecture')
  await teacher.page.goBack()
  await panel.getByRole('button', { name: `${words('commonUndo')} · What a fire needs` }).click()
  await expect(panel.getByText(words('changeUndone'))).toHaveCount(1)
  await panel.getByRole('button', { name: words('changeUndoAll') }).click()
  await expect(panel.getByText(words('changeUndone'))).toHaveCount(3)
})

test('a teacher brings a material, writes questions and an exam from them, and lays out a path', async ({ arrive, staff }) => {
  const teacher = await arrive('content-manager', 'organization')
  const { page, words } = teacher
  const { collection } = await staff.course(`By hand ${Date.now()}`)
  const main = page.getByRole('main')
  const confirmed = async (name: string) => {
    await teacher.button(name).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name }).click()
    await expect(page.getByRole('alertdialog')).toBeHidden()
  }

  // The browser reads the file, and what it read can be checked before it is saved.
  await teacher.open(`/teach/courses/${collection}/materials`)
  await teacher.link(words('teachNewMaterial')).click()
  await teacher.audit('bringing a material')
  const chooser = page.waitForEvent('filechooser')
  await main.getByRole('button', { name: words('teachMaterialDrop') }).click()
  await (await chooser).setFiles({ name: 'handbook.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf(['Heat, fuel and air feed a fire.', 'Never use water on burning oil.'])) })
  await expect(page.getByLabel(words('materialTitle'))).toHaveValue('handbook')
  await page.getByLabel(words('materialTitle')).fill('Warden handbook')
  await teacher.audit('a material that was read')
  await teacher.button(words('managerSaveDraft')).click()
  await expect(page).toHaveURL(/teach\/materials\//)
  await confirmed(words('materialPublish'))
  await expect(main.getByText(words('managerPublished')).first()).toBeVisible()
  await teacher.audit('a published material')

  await teacher.open(`/teach/courses/${collection}/questions`)
  await teacher.button(words('teachNewSet')).click()
  await page.getByRole('dialog').getByLabel(words('itemName')).fill('Fires')
  await page.getByRole('dialog').getByRole('button', { name: words('commonCreate') }).click()
  await teacher.button(words('managerAddQuestion')).click()
  await page.getByLabel(words('managerPrompt')).fill('What puts out burning oil?')
  const option = (letter: string) => page.getByRole('group', { name: words('managerOption', { letter }) })
  for (const [letter, text] of [['A', 'A lid'], ['B', 'Water']] as const) await option(letter).getByLabel(words('questionOptionText')).fill(text)
  await option('A').getByText(words('managerCorrectOption')).click()
  await teacher.audit('writing a question')
  await teacher.button(words('learningSave')).click()
  await expect(page.getByText(words('managerSaved'))).toBeVisible()
  // Taken out and brought back by discarding, the question is there once, also when Undo is pressed as well.
  await teacher.button(words('practiceRemoveQuestionNumber', { position: 1 })).click()
  await teacher.button(words('commonDiscardChanges')).click()
  await teacher.button(words('commonUndo')).click()
  await expect(teacher.button(words('learningSave'))).toBeDisabled()
  // Messages stay for as long as the pointer rests on them.
  await page.mouse.move(0, 0)
  // On a phone the open question has the page to itself.
  const back = teacher.link(words('practiceSetBackToQuestions'))
  if (await back.isVisible()) await back.click()
  await confirmed(words('practiceSetPublish'))

  await teacher.open(`/teach/courses/${collection}/exams`)
  await teacher.link(words('teachNewExam')).click()
  await page.getByLabel(words('examTitleLabel')).fill('Fire test')
  await teacher.button(words('examAddSection')).click()
  await page.getByRole('menuitem', { name: /Fires/ }).click()
  await teacher.audit('a new exam')
  await teacher.button(words('learningSave')).click()
  await expect(page).toHaveURL(/teach\/exams\//)
  await confirmed(words('examPublish'))
  await expect(main.getByText(words('managerPublished')).first()).toBeVisible()

  await teacher.open(`/teach/courses/${collection}`)
  await teacher.button(words('teachNewPath')).click()
  await page.getByRole('dialog').getByLabel(words('itemName')).fill('Fire basics')
  await page.getByRole('dialog').getByRole('button', { name: words('commonCreate') }).click()
  await teacher.button(words('learningAddModule')).click()
  await page.getByLabel(words('learningModuleTitle')).fill('First things')
  await teacher.button(words('managerAdd')).click()
  await teacher.button(words('learningAddLecture')).click()
  await page.getByLabel(words('lectureTitleField')).fill('What a fire needs')
  await page.keyboard.press('Enter')
  await expect(teacher.link(/What a fire needs/)).toBeVisible()
  await teacher.audit('a path being laid out')
})

test('someone who runs the office has a group proposed, and makes it with a press', async ({ arrive }) => {
  const office = await arrive('administrator', 'organization')
  const { page, words } = office
  const panel = page.getByRole('dialog', { name: words('assistantGuide') })
  await office.open('/manage/groups')
  // Until the page is there they are still on the one before, and a question would be about that.
  await expect(page.getByRole('heading', { level: 1, name: words('navGroups') })).toBeVisible()
  await office.button(words('assistantAskGuide')).click()
  await panel.getByRole('textbox').fill('Make a group for the evening class.')
  await panel.getByRole('button', { name: words('assistantSend') }).click()
  const proposed = panel.getByRole('list', { name: words('assistantChanges') })
  await expect(proposed.getByText(/Evening/)).toBeVisible()
  const name = (await proposed.getByText(/^Evening/).textContent())!
  await expect(page.getByRole('main').getByText(name)).toHaveCount(0)
  await office.audit('a group proposed')
  await panel.getByRole('button', { name: new RegExp(words('changePress')) }).click()
  await expect(proposed.getByText(words('changeDone'))).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name })).toBeVisible()
})
