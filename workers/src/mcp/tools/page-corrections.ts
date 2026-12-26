import { z } from 'zod'
import { lessonId, type LessonPage } from '@testready/shared'

/**
 * Corrections of one lesson page (the `correct_page` tool). A page is stored and checked whole, so a correction is put into
 * the page as it is, and the page saved as any other; the ids of a page's regions, objects and steps are all different, so
 * an id alone names a part.
 */

const lists = ['regions', 'objects', 'steps'] as const
type Part = { id: string } & Record<string, unknown>
type Parts = Record<typeof lists[number], Part[]>

const parts = (what: string) => z.array(z.looseObject({ id: lessonId })).default([]).describe(what)
export const corrections = z.strictObject({
  replace: z.array(z.strictObject({ id: lessonId.describe('The object or step'), find: z.string().min(1).describe('Text that is in it once, exactly as it is there'), with: z.string() })).default([])
    .describe('Made first, in order'),
  objects: parts('Each with the id of an object and the fields that change, each field whole: {"id": "title", "box": {…}}. null takes a field away. A new id adds an object, which then has all its fields'),
  steps: parts('The same for steps; a new one goes last, unless stepOrder says otherwise'),
  regions: parts('The same for regions'),
  remove: z.array(lessonId).default([]).describe('Ids of objects, steps and regions to take out. Steps that name an object taken out must change too'),
  stepOrder: z.array(lessonId).optional().describe('The id of every step in order, when that changes'),
})
type Corrections = z.output<typeof corrections>

/** `value` with `find` replaced in the texts it holds, at any depth, and how often it was there. */
function replaced(value: unknown, find: string, by: string): { value: unknown; times: number } {
  if (typeof value === 'string') {
    const pieces = value.split(find)
    return { value: pieces.join(by), times: pieces.length - 1 }
  }
  if (typeof value !== 'object' || value === null) return { value, times: 0 }
  let times = 0
  const inside = (entry: unknown) => {
    const made = replaced(entry, find, by)
    times += made.times
    return made.value
  }
  const made = Array.isArray(value) ? value.map(inside) : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === 'id' ? entry : inside(entry)]))
  return { value: made, times }
}

/** `page` with the corrections in it, or why they do not fit it. Whether the page is then a good one, its schema says as it is saved. */
export function corrected(page: LessonPage, { replace, remove, stepOrder, ...changed }: Corrections): { page: LessonPage } | { refused: string } {
  const now = Object.fromEntries(lists.map(list => [list, [...page[list]] as Part[]])) as Parts
  const listOf = (id: string) => lists.find(list => now[list].some(part => part.id === id))
  for (const { id, find, with: by } of replace) {
    const list = listOf(id)
    if (!list) return { refused: `This page has no part "${id}"` }
    const index = now[list].findIndex(part => part.id === id)
    const { value, times } = replaced(now[list][index], find, by)
    if (times !== 1) return { refused: times ? `"${id}" has the text ${JSON.stringify(find)} ${times} times. Give more of the text around it, or the whole field` : `"${id}" does not have the text ${JSON.stringify(find)}` }
    now[list][index] = value as Part
  }
  for (const list of lists) {
    for (const { id, ...fields } of changed[list]) {
      const at = listOf(id)
      if (at && at !== list) return { refused: `"${id}" is one of the page's ${at}, not of its ${list}` }
      const index = now[list].findIndex(part => part.id === id)
      const part = Object.fromEntries(Object.entries({ ...now[list][index], id, ...fields }).filter(([, value]) => value !== null)) as Part
      if (index < 0) now[list].push(part)
      else now[list][index] = part
    }
  }
  for (const id of remove) {
    const list = listOf(id)
    if (!list) return { refused: `This page has no part "${id}"` }
    now[list] = now[list].filter(part => part.id !== id)
  }
  if (stepOrder) {
    const steps = new Map(now.steps.map(step => [step.id, step]))
    if (stepOrder.length !== steps.size || new Set(stepOrder).size !== steps.size || !stepOrder.every(id => steps.has(id))) {
      return { refused: `stepOrder names each step of the page once: ${[...steps.keys()].join(', ')}` }
    }
    now.steps = stepOrder.map(id => steps.get(id)!)
  }
  return { page: { ...page, ...now } as unknown as LessonPage }
}

/** The answer to a save of `page` alone, whose issues name a part by its id, since who corrected it did not count the parts. */
export function namingParts(body: unknown, page: LessonPage) {
  const { issues } = body as { issues?: string[] }
  return issues ? { ...body as object, issues: issues.map(issue => issue.replace(/^pages\.0\.(regions|objects|steps)\.(\d+)/, (_, list: typeof lists[number], index: string) => page[list][Number(index)]!.id)) } : body
}
