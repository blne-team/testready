import { Hono } from 'hono'
import { z } from 'zod'
import { learningPublicationInput, requestBodyLimits, syllabusBodyBytes, type LectureChange, type LectureDraftRead, type MaterialSectionPage, type ReleaseQuestionPage } from '@testready/shared'
import { organizationRoute } from '../../access/routes'
import { authorize } from '../../access/access'
import { fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idField, idParam as param, notFound, numberParam, parsed, parseValue, positionCursor } from '../../platform/web/request'
import { wholeUpload } from '../../platform/storage/stored-objects'
import { collectionLearningCursor, LearningAuthoring } from './authoring'
import { guideBody, learningBody, lectureBody, lectureImageBody, moduleBody, syllabusBody } from './input'
import type { Published } from './store'
import { LectureMedia } from '../lectures/lecture-media'
import { LectureNarration } from '../lectures/lecture-narration'
import { narrationClip } from '../lectures/narration-clips'
import { stillThere, unsavedDraft } from './answers'
import { fileUse } from '../storage/stored-file-uses'

/**
 * One authoring API for staff learnings and members' own learnings; `LearningAuthoring` decides who may do what in SQL.
 * Lessons, their narration and guide previews are served by `composingRoutes`, mounted beside it.
 */
export const authoringRoutes = new Hono<App>()
const at = organizationRoute(authoringRoutes)
/** Each statement decides who the author is, so the routes admit any session of the organization. */
const route = (method: Parameters<typeof at>[0], path: string, ...handlers: Parameters<typeof at>[4][]) => at(method, `/authoring${path}`, 'guarded', 'organization', ...handlers)
const size = requestBodyLimit(requestBodyLimits.learning)
const authoring = (c: RequestContext) => new LearningAuthoring(c)
const clipField = z.string().regex(narrationClip)

/** A page of a collection's staff learnings that the session may read, after the `cursor` query value. */
at('GET', '/collections/:id/learnings', 'guarded', 'organization', async c =>
  c.json(await authoring(c).collectionLearnings(param(c, 'id'), collectionLearningCursor(c.req.query('cursor')))))

route('PUT', '/learnings/:id', size, async c => {
  const id = param(c, 'id')
  const body = await parsed(c, learningBody)
  const input = { title: body.title, description: body.description, references: body.references }
  const store = authoring(c)
  if (body.revision !== null) {
    const learning = await store.saveLearning(id, input, body.revision)
    return learning ? c.json({ learning }) : unsavedDraft(c, 'learning', id, body.revision, () => store.learning(id))
  }
  // A replay of the same id returns the learning already made.
  const learning = await store.createLearning(id, body.collectionId, input, body.owned)
  if (learning) return c.json({ learning })
  const full = body.owned ? await store.atOwnLimit() : null
  if (full) return fail(c, 'learning_limit', 409, full)
  // Staff who may write there named a section that is not the collection's; anyone else learns nothing of the collection.
  return !body.owned && (await authorize(c.get('scope'), 'content.write', body.collectionId)).allowed ? fail(c, 'source_unavailable', 409) : notFound(c)
})

route('GET', '/learnings/:id', async c => {
  const workspace = await authoring(c).workspace(param(c, 'id'))
  return workspace ? c.json({ workspace }) : notFound(c)
})

/**
 * Orders the syllabus in one guarded change: every module and lecture of the learning, in order, at the revisions the
 * author read. A list that leaves out or adds an item, or names a stale revision, is answered with the syllabus as it is.
 */
route('PUT', '/learnings/:id/syllabus', requestBodyLimit(syllabusBodyBytes), async c => {
  const id = param(c, 'id')
  const order = await parsed(c, syllabusBody)
  const store = authoring(c)
  const syllabus = await store.orderSyllabus(id, order)
  return syllabus ? c.json(syllabus) : stillThere(c, 'learning', id, { current: await store.parts(id) })
})

/**
 * Publishes parts of a staff learning together or not at all; an own learning has nothing to publish. Publishing is a
 * person's decision, which no agent's role holds. A lecture goes live only with a lesson and every clip of its narration
 * (`POST /lectures/:id/narration`, in rounds) when the organization has a speech provider; one without speech publishes
 * without narration.
 */
route('PUT', '/learnings/:id/publication', size, async c => {
  const id = param(c, 'id')
  const { items } = await parsed(c, learningPublicationInput)
  const store = authoring(c)
  if (!await store.learningOf('learning', id)) return notFound(c)
  if (!(await authorize(c.get('scope'), 'content.publish', id)).allowed) return fail(c, 'not_allowed', 403)
  const [narration, missing] = [[] as { lecture: string; clip: string }[], new Map<string, number>()]
  for (const { id: lecture, revision } of items.filter(item => item.kind === 'lecture')) {
    const needed = await new LectureNarration(c, lecture).needed(revision)
    narration.push(...(needed?.clips ?? []).map(clip => ({ lecture, clip })))
    if (needed?.missing) missing.set(lecture, needed.missing)
  }
  if (!missing.size && await store.publish(id, items, narration)) return c.json(await store.parts(id))
  const { moved, problems } = await store.unpublished(id, items, missing)
  return moved.length ? fail(c, 'management_conflict', 409, { current: await store.parts(id) }) : fail(c, 'not_ready', 409, { problems })
})

/** Withdraws a part of a staff learning from its learners, answering every part as it is now. */
for (const [path, kind] of [['/learnings/:id', 'learning'], ['/modules/:id', 'module'], ['/lectures/:id', 'lecture'], ['/learnings/:id/guide', 'guide']] as [string, Published][]) {
  route('DELETE', `${path}/publication`, async c => {
    const store = authoring(c)
    const learning = await store.learningOf(kind, param(c, 'id'))
    if (!learning) return notFound(c)
    if (!(await authorize(c.get('scope'), 'content.publish', learning)).allowed) return fail(c, 'not_allowed', 403)
    return c.json(await store.withdraw(kind, param(c, 'id')))
  })
}

for (const kind of ['learning', 'module', 'lecture'] as const) {
  route('DELETE', `/${kind}s/:id`, async c => {
    const id = param(c, 'id')
    // An item in the author's reach that is not removable: something learners see still depends on it.
    return await authoring(c).remove(kind, id) ? c.body(null, 204) : stillThere(c, kind, id)
  })
}

route('PUT', '/modules/:id', size, async c => {
  const id = param(c, 'id')
  const { learningId, revision, ...input } = await parsed(c, moduleBody)
  const store = authoring(c)
  const module = await store.saveModule(id, learningId, input, revision)
  if (module) return c.json({ module })
  if (revision === null) return await store.exceedsSyllabus(learningId, 1, 0) ? fail(c, 'syllabus_limit', 409) : stillThere(c, 'learning', learningId)
  return unsavedDraft(c, 'module', id, revision, () => store.module(id))
})

// The lecture draft with its lesson's header and first page of pages; `GET /lectures/:id/lesson` reads the rest.
route('GET', '/lectures/:id', async c => {
  const lecture = await authoring(c).lecture(param(c, 'id'))
  return lecture ? c.json(lecture satisfies LectureDraftRead) : notFound(c)
})

route('PUT', '/lectures/:id', size, async c => {
  const id = param(c, 'id')
  const body = await parsed(c, lectureBody)
  const input = { title: body.title, objectives: body.objectives, references: body.references, practice: body.practice, announced: body.announced }
  const store = authoring(c)
  const saved = await store.saveLecture(id, body.learningId, input, body.revision === null ? { moduleId: body.moduleId } : { revision: body.revision })
  if (saved) return c.json(saved satisfies LectureChange)
  if (body.revision !== null) return unsavedDraft(c, 'lecture', id, body.revision, () => store.lectureSummary(id))
  if (await store.exceedsSyllabus(body.learningId, 0, 1)) return fail(c, 'syllabus_limit', 409)
  // The learning is theirs to edit, but the new lecture names what it may not use, or a module outside the learning.
  return await store.reach('learning', body.learningId) === 'edit' ? fail(c, 'source_unavailable', 409) : stillThere(c, 'learning', body.learningId)
})

/**
 * The files authors add to a lecture's lesson, images and animations: uploaded, or images generated with the
 * organization's image provider (an author who may also generate images), and served to its authors and to learners who
 * can open the published lecture.
 */
route('PUT', '/lectures/:id/media/:media', wholeUpload, c => new LectureMedia(c, param(c, 'id'), fileUse).upload(param(c, 'media')))
route('POST', '/lectures/:id/media', async c => {
  const { prompt } = await parsed(c, lectureImageBody, { details: true })
  return new LectureMedia(c, param(c, 'id'), fileUse).generate(prompt)
})
route('GET', '/lectures/:id/media/:media', c => new LectureMedia(c, param(c, 'id'), fileUse).serve(param(c, 'media')))

route('PUT', '/learnings/:id/guide', size, async c => {
  const id = param(c, 'id')
  const { instructions, revision } = await parsed(c, guideBody)
  const store = authoring(c)
  const guide = await store.saveGuide(id, instructions, revision)
  return guide ? c.json({ guide }) : unsavedDraft(c, 'guide', id, revision, () => store.guide(id))
})

/** A page of the questions of a practice set release in the learning's collection, for a lecture's checkpoint. */
route('GET', '/learnings/:id/questions', async c => {
  const id = param(c, 'id')
  const store = authoring(c)
  const page = await store.questions(id, { setId: parseValue(idField, c.req.query('set')), version: numberParam(c.req.query('version'), 1) }, positionCursor(c.req.query('cursor')))
  // An author who cannot read the learning learns nothing about its collection's sets, not even that a set is empty.
  return page.items.length || await store.learningOf('learning', id) ? c.json(page satisfies ReleaseQuestionPage) : notFound(c)
})

/** A page of the sections of a published material of the learning's collection, at that revision, for citing one. */
route('GET', '/learnings/:id/materials/:materialId/revisions/:revision/sections', async c => {
  const page = await authoring(c).materialSections(param(c, 'id'), param(c, 'materialId'), numberParam(c.req.param('revision'), 0), positionCursor(c.req.query('cursor')))
  return page ? c.json(page satisfies MaterialSectionPage) : notFound(c)
})

/** A narration clip of the lecture, for its authors and for learners who can read the published lecture. */
route('GET', '/lectures/:id/narration/:clip', c => new LectureNarration(c, param(c, 'id')).serve(parseValue(clipField, c.req.param('clip'))))
