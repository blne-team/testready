import type { Locator } from '@playwright/test'
import { lectures } from '../course.ts'
import { expect, test, type Person } from '../people.ts'

const lecture = lectures.find(({ lesson }) => lesson.pages.some(page => page.objects.some(({ kind }) => kind === 'readout')))!
const [machine, ...rest] = lecture.lesson.pages
const objects = new Map(rest.flatMap(page => page.objects).map(object => [object.id, object]))

/** Long enough for the lesson to move something over a sentence, which takes as long as reading it. */
const sentenceMs = 25_000

/** Pulls whatever is at `from`, a place within `area` in shares of its size, to another place within it, as a hand does. */
async function pull({ page }: Person, area: Locator, from: [number, number], to: [number, number]) {
  await area.scrollIntoViewIfNeeded()
  const box = (await area.boundingBox())!
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const
  await page.mouse.move(...at(from))
  await page.mouse.down()
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 4 })
  await page.mouse.move(...at(to), { steps: 4 })
  await page.mouse.up()
}

test('someone turns a machine round to look inside, and finds its parts by name', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.link(words('homeAllLectures')).click()
  await learner.link(new RegExp(lecture.title)).click()
  await learner.button(words('lessonStart')).click()
  const model = page.getByRole('application', { name: /A generator/ })
  const picture = () => model.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const view = (name: string) => page.getByRole('group', { name: words('modelViews') }).getByRole('button', { name, exact: true })
  await expect(model).toBeVisible()
  await expect(page.locator('[data-drawing]')).toHaveCount(0)
  await expect(view('Side')).toHaveAttribute('aria-pressed', 'true')

  // It turns with the hand and with the keyboard, and goes back to how the lesson shows it.
  // The start card goes first, which lies over it.
  await model.hover()
  const before = await picture()
  await pull(learner, model, [0.4, 0.5], [0.7, 0.5])
  await expect(view('Side')).toHaveAttribute('aria-pressed', 'false')
  const pulled = await picture()
  expect(pulled).not.toBe(before)
  await model.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(picture).not.toBe(pulled)
  await learner.button(words('modelReset')).click()
  await expect(view('Side')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(picture).toBe(before)

  // A part stands out by its name, or by choosing it on the model.
  const part = (name: string) => page.getByRole('group', { name: words('modelParts') }).getByRole('button', { name, exact: true })
  await part('Brushes').click()
  await expect(part('Brushes')).toHaveAttribute('aria-pressed', 'true')
  await learner.audit('a model with one part in front')
  await part('Brushes').click()
  await expect.poll(picture).toBe(before)

  // The lesson turns the coil by its control, and at last looks from the end.
  const next = learner.button(words('lessonNextStep'))
  for (let step = 1; step < machine!.steps.length; step++) await next.click()
  await expect(view('End')).toHaveAttribute('aria-pressed', 'true', { timeout: sentenceMs })
  await learner.audit('a model seen from its end')
})

// It plays two sentences to their end.
test.setTimeout(120_000)
test('someone finds out how a generator works by moving its parts', async ({ arrive }) => {
  const learner = await arrive('learner')
  const { page, words } = learner
  await learner.link(words('homeAllLectures')).click()
  await learner.link(new RegExp(lecture.title)).click()
  await learner.button(words('lessonStart')).click()
  const next = learner.button(words('lessonNextStep'))
  const shown = (id: string) => page.locator(`[data-object-id="${id}"]`)
  const angle = page.getByRole('slider', { name: (objects.get('angle') as { text: string }).text })
  const turned = async () => Number(await angle.getAttribute('aria-valuenow'))
  const answer = (text: string) => page.getByRole('button', { name: text, exact: true })

  for (let step = 1; step <= machine!.steps.length; step++) await next.click()

  // The coil turns in their hand, and its control says how far, before they answer from what they saw.
  await next.click()
  await expect(angle).toBeVisible()
  await pull(learner, shown('coil'), [0.5, 0.12], [0.88, 0.5])
  await expect.poll(turned).toBeGreaterThan(80)
  expect(await turned()).toBeLessThan(100)
  await learner.audit('a figure to turn by hand')
  await answer('When the coil lies along the field').click()

  // The lesson shows it over its sentence, and the number follows.
  const volts = shown('volts')
  await expect(volts).toContainText('10', { timeout: sentenceMs })
  await expect(next).toBeEnabled()
  await next.click()
  await expect(shown('wave')).toBeVisible()

  // The dot on the wave and the coil are one: pulled to a quarter of the turn, both stand there.
  const dot = shown('wave').locator('.board-plot-handle')
  const behind = page.locator('.lesson-back')
  await expect(dot).toBeVisible()
  await expect.poll(turned, { timeout: sentenceMs }).toBeGreaterThan(355)
  // As the voice turns to the two of them the rest steps back, and can still be read.
  await expect(behind.first()).toBeVisible({ timeout: sentenceMs })
  await expect(shown('wave')).not.toHaveClass(/lesson-back/)
  await expect(shown('volts')).toHaveClass(/lesson-back/)
  await learner.audit('a figure with one thing in front')
  await dot.scrollIntoViewIfNeeded()
  const [from, plane] = [(await dot.boundingBox())!, (await shown('wave').boundingBox())!]
  const share = (x: number, y: number): [number, number] => [(x - plane.x) / plane.width, (y - plane.y) / plane.height]
  const start = share(from.x + from.width / 2, from.y + from.height / 2)
  await pull(learner, shown('wave'), start, [start[0] * 0.33, start[1]])
  await expect.poll(turned).toBeLessThan(180)
  await expect(behind).toHaveCount(0)
  // The keyboard does the same, by the control.
  await angle.focus()
  for (let presses = 0; presses < 200 && await turned() !== 90; presses++) await page.keyboard.press(await turned() > 90 ? 'ArrowDown' : 'ArrowUp')
  await expect(volts).toContainText('10')

  // Half the voltage at the same angle takes a weaker field: they pull a magnet away.
  await next.click()
  await angle.focus()
  for (let presses = 0; presses < 300 && await turned() !== 90; presses++) await page.keyboard.press(await turned() > 90 ? 'ArrowDown' : 'ArrowUp')
  await pull(learner, shown('north'), [0.5, 0.3], [-0.06, 0.3])
  await expect(volts).toContainText(/5[.,٫]1|٥٫١/)
  await learner.audit('a figure, its number and its curve')
  await answer('The distance between the magnets').click()
  await expect(page.getByText(words('lessonWaiting'))).toBeHidden()
})
