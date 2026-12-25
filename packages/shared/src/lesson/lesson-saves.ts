import { packBatches } from '../base/batches.ts'
import { splitLesson, type LessonDocument, type LessonPage } from './lesson.ts'
import { requestBodyLimits } from '../base/limits.ts'
import { plotExpressionChars, plotLimits } from '../board/plot.ts'

/** One save of a lesson's pages, as `PUT …/lectures/:id/lesson` takes it without the revision it is made at. */
export interface LessonSave {
  lang: string
  macros?: Record<string, string>
  order: string[]
  pages: LessonPage[]
}

/**
 * A page larger than one save can carry on its own (`requestBodyLimits.lesson`), which the author makes smaller.
 * @internal The tests tell it from another error.
 */
export class LessonPageTooLarge extends Error {
  readonly page: string

  constructor(page: string) {
    super(`Page ${page} is larger than one save`)
    this.page = page
  }
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/**
 * The saves that store `lesson` whole, in order: its pages in batches whose bodies fit `requestBodyLimits.lesson` and whose
 * plots' expressions fit `plotLimits.saveExpressionChars` (as each page's do), each ordering the pages saved so far, so the
 * last leaves the lesson exactly as the file holds it. Throws `LessonPageTooLarge` for a page no save can carry.
 */
export function lessonSaves(lesson: LessonDocument): LessonSave[] {
  const { header: { lang, macros }, pages } = splitLesson(lesson)
  // A save is sized before the revision it is made at is known: as large as any.
  const envelopeBytes = bytesOf({ lang, ...macros && { macros }, order: [], pages: [], revision: Number.MAX_SAFE_INTEGER })
  const idBytes = (page: LessonPage) => bytesOf(page.id) + 1
  const pageBytes = (page: LessonPage) => bytesOf(page) + 1
  let order = 0
  for (const page of pages) {
    order += idBytes(page)
    if (envelopeBytes + order + pageBytes(page) > requestBodyLimits.lesson) throw new LessonPageTooLarge(page.id)
  }
  const batches = packBatches(pages, {
    envelopeBytes, maxBytes: requestBodyLimits.lesson, entryBytes: pageBytes, carriedBytes: idBytes,
    budgets: [{ of: page => plotExpressionChars(page.objects), max: plotLimits.saveExpressionChars }],
  })
  let saved = 0
  return batches.map(batch => {
    saved += batch.length
    return { lang, ...macros && { macros }, order: pages.slice(0, saved).map(page => page.id), pages: batch }
  })
}
