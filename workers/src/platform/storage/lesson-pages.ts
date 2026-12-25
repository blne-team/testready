import { joinLesson, pageLimits, type LessonDocument, type LessonHeader, type LessonPage } from '@testready/shared'
import { bytePage, bytePageOf, type PageBounds } from '../web/http'

/**
 * The one way every reader reaches a lecture's lesson. A lesson is stored as its header (`$.lesson` of the lecture's draft
 * or publication) and its pages, one row of `lecture_pages` each in the same copy, so no lesson is bounded by the size of
 * one value. SQL rules join the pages (`onLessonPage`, `lessonObjectsOf`, `lessonStepsOf`, `lessonStopsOf`); readers read the
 * pages in order a page of them at a time (`lessonPagesPage`, `lessonPagesOf`), each joined to the header (`lessonOf`).
 */

/** A lecture's lesson in one of its two copies: the author's draft, or the publication learners read. */
export type LessonCopy = 'draft' | 'publication'

/** Page row `page` is one of lecture `lecture`'s pages in `copy`, in organization `organization` (SQL expressions; ?1 in a statement of one). */
export const onLessonPage = (page: string, lecture: string, copy: LessonCopy, organization = '?1') =>
  `(${page}.organization_id = ${organization} AND ${page}.lecture_id = ${lecture} AND ${page}.copy = '${copy}')`

/**
 * The objects of lecture `lecture`'s lesson in `copy`, as a join of its page rows `page` and their objects `object` (each
 * object's JSON in `object.value`), for a `FROM` or `JOIN` the caller extends.
 */
export const lessonObjectsOf = (lecture: string, copy: LessonCopy, organization?: string) =>
  `lecture_pages page JOIN json_each(page.page, '$.objects') object ON ${onLessonPage('page', lecture, copy, organization)}`

/** The steps of lecture `lecture`'s lesson in `copy`, as a join of its page rows `page` and their steps `step`, as `lessonObjectsOf`. */
export const lessonStepsOf = (lecture: string, copy: LessonCopy, organization?: string) =>
  `lecture_pages page JOIN json_each(page.page, '$.steps') step ON ${onLessonPage('page', lecture, copy, organization)}`

/**
 * The question stops of lecture `lecture`'s lesson in `copy`, as a join for a `FROM` or `JOIN`: each `stop` row is a
 * question object (`stop.value`) that a step (`<stop>_step`) of its page (`<stop>_page`) asks. A stop's place in the
 * lesson is its page's `position` and its step's `key` on the page.
 */
export const lessonStopsOf = (lecture: string, copy: LessonCopy, stop = 'stop') => `lecture_pages ${stop}_page
  JOIN json_each(${stop}_page.page, '$.steps') ${stop}_step ON ${onLessonPage(`${stop}_page`, lecture, copy)}
  JOIN json_each(${stop}_page.page, '$.objects') ${stop} ON json_extract(${stop}.value, '$.id') = json_extract(${stop}_step.value, '$.ask')`

/** A page of a lesson's pages: at most `pageLimits.lessonPages` pages, fewer once they hold `pageLimits.lessonBytes` (at least one). */
const lessonPageBounds: PageBounds = { count: pageLimits.lessonPages, bytes: pageLimits.lessonBytes }

/** A row of `lessonPagesPage`: a page's position and JSON, with where it starts in the page of pages. */
export type LessonPageRow = { position: number; page: string; page_start: number }

/**
 * A statement's SQL reading a page of the pages (`lessonPageBounds`), in order after the position `after` (a SQL expression),
 * of the lesson in `copy` of each lecture `l` that `from` (a `FROM` clause naming the lecture `l`) and `where` select: the
 * same rows and the same rule as the statement that reads the lecture, run in its batch. Read it with `lessonPagesOf`.
 */
export const lessonPagesPage = (from: string, where: string, copy: LessonCopy, after: string) => bytePage(`SELECT page.position,
  page.page, page.bytes AS size ${from} JOIN lecture_pages page ON ${onLessonPage('page', 'l.id', copy)}
  WHERE ${where} AND page.position > ${after} ORDER BY page.position`, 'position', lessonPageBounds)

/**
 * The page of pages `lessonPagesPage` read, as a lesson of those pages under its stored header (JSON, or null for no
 * lesson, which has no pages), and the cursor of the next page of pages, null on the last.
 */
export function lessonPagesOf(header: string | null, rows: LessonPageRow[]) {
  const { page, last } = bytePageOf(rows, lessonPageBounds)
  return { lesson: lessonOf(header, page), nextCursor: last ? String(last.position) : null }
}

/** The lesson of its stored header (JSON, or null for no lesson) and page rows `pages` in order. */
function lessonOf(header: string | null, pages: readonly { page: string }[]): LessonDocument | null {
  return header === null ? null : joinLesson(JSON.parse(header) as LessonHeader, pages.map(row => JSON.parse(row.page) as LessonPage))
}
