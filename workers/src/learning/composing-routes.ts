import { Hono } from 'hono'
import { lessonProblems, lessonSchemaVersion, requestBodyLimits, type DraftLessonPages, type LessonChange, type LessonChecks, type LessonHeader, type PreparedNarration } from '@testready/shared'
import { hostedRoute, type RouteOptions } from '../platform/authorization'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { idParam as param, notFound, parsed, parseValue, positionCursor } from '../platform/request'
import { lessonSaveBody, sectionsQuery } from './authoring-input'
import { AuthoringSources } from './authoring-sources'
import { atRevision, refused } from './authoring-routes'
import { beforeFirstPage } from './authoring-store'
import { LectureNarration, unprepared } from './lecture-narration'

/** Lessons and their narration, and the section text authors write from. */
export const composingRoutes = new Hono<App>()
const route = hostedRoute(composingRoutes)
const read: RouteOptions = { agent: 'learning:read' }
const author: RouteOptions = { agent: 'learning:author' }
const lessonSize = requestBodyLimit(requestBodyLimits.lesson, 'lesson_too_large')
const sources = (c: RequestContext) => new AuthoringSources(c)

/**
 * The page of the draft lesson's pages after the page position `cursor` names, at the draft revision now, which it names:
 * the editor and agents read a lesson's pages after the first page `GET /lectures/:id` answers with.
 */
route('GET', '/lectures/:id/lesson', 'learning.author', read, async c => {
  const pages = await sources(c).lessonPages(param(c, 'id'), positionCursor(c.req.query('cursor')) ?? badRequest())
  return pages ? c.json(pages satisfies DraftLessonPages) : notFound(c)
})

/** What the checks find in the draft lesson, a page of its pages at a time as `GET …/lesson` reads them, from the first without a cursor. */
route('GET', '/lectures/:id/checks', 'learning.author', read, async c => {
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
route('PUT', '/lectures/:id/lesson', 'learning.author', author, lessonSize, async c => {
  const id = param(c, 'id')
  const { revision, lang, macros, order, pages } = await parsed(c, lessonSaveBody, { details: true })
  const header: LessonHeader = { version: lessonSchemaVersion, lang, ...macros && { macros } }
  const save = { header, order, pages }
  const store = sources(c)
  const saved = await store.saveLesson(id, revision, save)
  if (saved !== null) {
    return c.json({ revision: saved, problems: lessonProblems({ pages }) } satisfies LessonChange)
  }
  const refusal = await store.lessonRefusal(id, revision, save)
  if (refusal?.media.length) return fail(c, 'lesson_media_unknown', 409, { media: refusal.media })
  if (refusal?.ids.length) return fail(c, 'lesson_id_taken', 409, { ids: refusal.ids })
  if (refusal?.pages.length) return fail(c, 'lesson_page_unknown', 409, { pages: refusal.pages })
  if (refusal?.text) return fail(c, 'text_storage_limit', 409, refusal.text)
  return refused(c, () => store.state('lecture', id), atRevision(revision))
})

/**
 * Prepares one round of the narration of the lecture's draft lesson: synthesizes at most `narrationLimits.clipsPerRequest`
 * of the clips it lacks with the site's speech provider, and answers how many remain; the editor and agents ask again
 * until none do. An author who can read the lecture but may not have its narration synthesized is refused.
 */
route('POST', '/lectures/:id/narration', 'learning.author', author, async c => {
  const id = param(c, 'id')
  const prepared = await new LectureNarration(c, id).prepare()
  if (typeof prepared === 'object') return c.json(prepared satisfies PreparedNarration)
  if (prepared === 'missing' && await sources(c).learningOf('lecture', id)) return fail(c, 'not_allowed', 403)
  return unprepared(c, prepared)
})

/** The text of material sections of the learning's collection, named `materialId:revision:sectionId`. */
route('GET', '/learnings/:id/sections', 'learning.author', read, async c => {
  const references = parseValue(sectionsQuery, c.req.queries('section') ?? [])
  const store = sources(c)
  const id = param(c, 'id')
  if (!await store.learningOf('learning', id)) return notFound(c)
  return c.json({ sections: await store.sectionTexts(id, references) })
})
