import { Hono } from 'hono'
import { lessonProblems, lessonSchemaVersion, publicationInput, requestBodyLimits, type DraftLessonPages, type LessonChange, type LessonChecks, type LessonHeader, type PreparedNarration } from '@testready/shared'
import { organizationRoute } from '../../access/routes'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idParam as param, notFound, parsed, positionCursor } from '../../platform/web/request'
import { lessonSaveBody } from './input'
import { AuthoringSources } from './sources'
import { unsavedDraft } from './answers'
import { beforeFirstPage } from './store'
import { LectureNarration, unprepared } from '../lectures/lecture-narration'

/** Lessons and their narration. */
export const composingRoutes = new Hono<App>()
const at = organizationRoute(composingRoutes)
/** Each statement decides who the author is, so the routes admit any session of the organization. */
const route = (method: Parameters<typeof at>[0], path: string, ...handlers: Parameters<typeof at>[4][]) => at(method, `/authoring${path}`, 'guarded', 'organization', ...handlers)
const lessonSize = requestBodyLimit(requestBodyLimits.lesson, 'lesson_too_large')
const sources = (c: RequestContext) => new AuthoringSources(c)

/** Takes the draft lesson away at `revision`. */
route('DELETE', '/lectures/:id/lesson', async c => {
  const [id, { revision }] = [param(c, 'id'), await parsed(c, publicationInput)]
  const now = await sources(c).removeLesson(id, revision)
  return now === null ? unsavedDraft(c, 'lecture', id, revision, () => sources(c).lectureSummary(id)) : c.json({ revision: now, problems: [] } satisfies LessonChange)
})

/**
 * The page of the draft lesson's pages after the page position `cursor` names, at the draft revision now, which it names:
 * the editor and agents read a lesson's pages after the first page `GET /lectures/:id` answers with.
 */
route('GET', '/lectures/:id/lesson', async c => {
  const pages = await sources(c).lessonPages(param(c, 'id'), positionCursor(c.req.query('cursor')) ?? badRequest())
  return pages ? c.json(pages satisfies DraftLessonPages) : notFound(c)
})

/** What the checks find in the draft lesson, a page of its pages at a time as `GET …/lesson` reads them, from the first without a cursor. */
route('GET', '/lectures/:id/checks', async c => {
  const pages = await sources(c).lessonPages(param(c, 'id'), positionCursor(c.req.query('cursor')) ?? beforeFirstPage)
  return pages ? c.json({ revision: pages.revision, problems: lessonProblems(pages), nextCursor: pages.nextCursor } satisfies LessonChecks) : notFound(c)
})

/**
 * Saves the draft lesson at the revision the author read, a batch of pages at a time (`lessonSaveBody`), and answers the new
 * revision with what the checks find in the pages it wrote (`lessonProblems`). Each page is validated by its schema; the Worker checks
 * that ids are unique in the whole lesson, that the order names only pages it has, and that the files the pages show are
 * the lecture's own, each for an object of its kind. A body larger than `requestBodyLimits.lesson` is refused as `lesson_too_large`, naming the limit; in
 * a learner's own learning, a save that would take them past their text quota as `text_storage_limit`.
 */
route('PUT', '/lectures/:id/lesson', lessonSize, async c => {
  const id = param(c, 'id')
  const { revision, lang, macros, order, pages } = await parsed(c, lessonSaveBody, { details: true })
  const header: LessonHeader = { version: lessonSchemaVersion, lang, ...macros && { macros } }
  const store = sources(c)
  const save = { header, order: order ?? [...new Set([...await store.pageOrder(id), ...pages.map(page => page.id)])], pages }
  const saved = await store.saveLesson(id, revision, save)
  if (saved !== null) {
    return c.json({ revision: saved, problems: lessonProblems({ pages }) } satisfies LessonChange)
  }
  const refusal = await store.lessonRefusal(id, revision, save)
  if (refusal?.media.length) return fail(c, 'lesson_media_unknown', 409, { media: refusal.media })
  if (refusal?.ids.length) return fail(c, 'lesson_id_taken', 409, { ids: refusal.ids })
  if (refusal?.pages.length) return fail(c, 'lesson_page_unknown', 409, { pages: refusal.pages })
  if (refusal?.text) return fail(c, 'text_storage_limit', 409, refusal.text)
  return unsavedDraft(c, 'lecture', id, revision, () => store.lectureSummary(id))
})

/**
 * Prepares one round of the narration of the lecture's draft lesson: synthesizes at most `narrationLimits.clipsPerRequest`
 * of the clips it lacks with the site's speech provider, and answers how many remain; the editor and agents ask again
 * until none do. An author who can read the lecture but may not have its narration synthesized is refused.
 */
route('POST', '/lectures/:id/narration', async c => {
  const id = param(c, 'id')
  const prepared = await new LectureNarration(c, id).prepareRound()
  if (typeof prepared === 'object') return c.json(prepared satisfies PreparedNarration)
  if (prepared === 'missing' && await sources(c).reach('lecture', id)) return fail(c, 'not_allowed', 403)
  return unprepared(c, prepared)
})
