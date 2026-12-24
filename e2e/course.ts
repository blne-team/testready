import { readFileSync } from 'node:fs'
import { lessonDocument } from '@testready/shared'
import { expect } from '@playwright/test'
import { coursePack } from '../workers/tests/fixtures/course-pack/index.ts'
import type { Person } from './people.ts'

/** The sample course the site opens with, and how someone who knows it, or does not, answers. */
interface Lecture { title: string; lesson: unknown }
const learning = JSON.parse(readFileSync(new URL('../workers/tests/fixtures/course-pack/learning.json', import.meta.url), 'utf8')) as { title: string; modules: { lectures: Lecture[] }[] }
export const lectures = learning.modules.flatMap(module => module.lectures).map(({ title, lesson }) => ({ title, lesson: lessonDocument.parse(lesson) }))
export const course = { title: coursePack.collection.title, subject: coursePack.collection.subject!, learning: learning.title, set: coursePack.practiceSets[0]!.title, exam: coursePack.exams![0]!.title, material: coursePack.materials[0]! }

type Question = { prompt: string; interaction: { kind: string; options?: { text: string; correct?: boolean }[]; blanks?: { accepted: string[] }[] } }
/** What a reader sees of Markdown text. */
const plain = (text: string) => text.replaceAll('*', '')
const questions: Question[] = coursePack.practiceSets.flatMap(set => set.questions.map(question => question.item as Question))
export const setQuestions = coursePack.practiceSets[0]!.questions.map(question => question.item as Question)

/** The practice question on the page, once it shows one. */
export async function asked({ page }: Person) {
  const shown = questions.map(question => page.getByText(plain(question.prompt), { exact: true }))
  await expect(shown.reduce((either, prompt) => either.or(prompt))).toBeVisible()
  for (const [index, prompt] of shown.entries()) if (await prompt.isVisible()) return questions[index]!
  throw new Error('The question went away')
}

/** Answers the question on the page, rightly or wrongly: practice checks what was chosen, and an exam saves it as it is. */
export async function answer(person: Person, question: Question, right = true) {
  const { page, words } = person
  if (question.interaction.kind === 'textEntry') {
    await page.getByLabel(words('practiceInputAnswer')).fill(right ? question.interaction.blanks![0]!.accepted[0]! : 'volt')
    await person.button(new RegExp(`^(${words('practiceCheck')}|${words('examSaveAnswer')})$`)).click()
    return
  }
  await page.getByRole('button').filter({ has: page.getByText(question.interaction.options!.find(option => !!option.correct === right)!.text, { exact: true }) }).click()
  const check = page.getByRole('button', { name: words('practiceCheck'), exact: true })
  if (await check.isVisible()) await check.click()
}

/** Goes through a lesson from where it stands to its end, answering its questions; `before` runs as each one waits. */
export async function study(person: Person, lesson: (typeof lectures)[number]['lesson'], before?: () => Promise<void>) {
  const { page, words } = person
  const next = person.button(words('lessonNextStep'))
  const place = page.getByRole('slider', { name: words('lessonTimeline') })
  const total = lesson.pages.reduce((sum, { steps }) => sum + steps.length, 0)
  const answers = lesson.pages.flatMap(({ objects }) => objects).flatMap(object => object.kind === 'question' && object.item.interaction.kind === 'choice' ? object.item.interaction.options : [])
    .filter(option => option.correct).map(option => page.getByRole('button', { name: plain(option.text), exact: true, disabled: false }))
  const waiting = page.getByRole('status').filter({ hasText: words('lessonWaiting') })
  // An answer may take the lesson on by itself, so where it stands is read each time.
  const at = async () => Number(await place.getAttribute('aria-valuenow'))
  for (let step = await at(); step < total; step = await at()) {
    await expect(next.and(page.locator(':enabled')).or(waiting).first()).toBeVisible()
    if (await waiting.isVisible()) {
      await before?.()
      await answers.reduce((either, answer) => either.or(answer)).click()
      await expect(waiting).toBeHidden()
    } else {
      await next.click()
      await expect.poll(at).toBeGreaterThan(step)
    }
  }
  await expect(waiting).toBeHidden()
}
