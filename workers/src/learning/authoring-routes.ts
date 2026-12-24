import { Hono } from 'hono'
import { z } from 'zod'
import { requestBodyLimits, syllabusBodyBytes, type LectureChange, type LectureDraftRead, type MaterialSectionPage, type ReleaseQuestionPage } from '@testready/shared'
import { hostedRoute, reauthorize, type RouteOptions } from '../platform/authorization'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { collectionLearningCursor, LearningAuthoring } from './authoring'
import { guideBody, learningBody, lectureBody, moduleBody, publicationBody, lectureImageBody, syllabusBody } from './authoring-input'
import { LectureMedia } from './lecture-media'
import { fileUse } from './stored-file-uses'
import { wholeUpload } from '../platform/stored-objects'
import { LectureNarration } from './lecture-narration'
import { narrationClip } from './narration-clips'
import { idField, idParam as param, notFound, numberParam, parsed, parseValue, positionCursor } from '../platform/request'

/**
 * One authoring API for staff learnings and learners' own learnings; `LearningAuthoring` decides who may do what in SQL.
 * Lessons, their narration and guide previews are served by `composingRoutes`, mounted beside it.
 */
export const authoringRoutes = new Hono<App>()
const route = hostedRoute(authoringRoutes)
/** The routes the MCP tools call, open to agents reading or authoring; every other route here is for people only. */
const read: RouteOptions = { agent: 'learning:read' }
const author: RouteOptions = { agent: 'learning:author' }
const size = requestBodyLimit(requestBodyLimits.learning)
const authoring = (c: RequestContext) => new LearningAuthoring(c)
const clipField = z.string().regex(narrationClip)

type ItemState = NonNullable<Awaited<ReturnType<LearningAuthoring['state']>>>

/**
 * Why a change was not made: the author lost access, the `item` is gone or out of their reach, or it conflicts with what
 * the item is now, such as a change it made since the author read it. `sourcesChanged` tells when the item is as the
 * author read it, but what it names no longer allows the change, such as a section whose material was republished.
 */
export async function refused(c: RequestContext, item: () => Promise<ItemState | null>, sourcesChanged: (item: ItemState) => boolean = () => false) {
  const access = await reauthorize(c, c.get('operation'))
  if (access.response) return access.response
  const current = await item()
  if (!current) return notFound(c)
  return fail(c, sourcesChanged(current) ? 'learning_sources_changed' : 'management_conflict', 409)
}
/** The item was at revision `expected` (null for one not made yet) when the author read it, and still is. */
export const atRevision = (expected: number | null) => (item: ItemState) => item.revision === expected

/** A page of a collection's staff learnings, after the `cursor` query value. */
route('GET', '/collections/:id/learnings', 'content.read', read, async c =>
  c.json(await authoring(c).collectionLearnings(param(c, 'id'), collectionLearningCursor(c.req.query('cursor')))))

route('PUT', '/learnings/:id', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const body = await parsed(c, learningBody)
  const input = { title: body.title, description: body.description, references: body.references }
  const store = authoring(c)
  if (body.revision !== null) {
    const learning = await store.saveLearning(id, input, body.revision)
    return learning ? c.json({ learning }) : refused(c, () => store.state('learning', id), atRevision(body.revision))
  }
  // A replay of the same id returns the learning already made.
  const learning = await store.createLearning(id, body.collectionId, input, body.owned)
  if (learning) return c.json({ learning })
  const full = body.owned ? await store.atOwnLimit() : null
  return full ? fail(c, 'learning_limit', 409, full) : notFound(c)
})

route('GET', '/learnings/:id', 'learning.author', read, async c => {
  const workspace = await authoring(c).workspace(param(c, 'id'))
  return workspace ? c.json({ workspace }) : notFound(c)
})

/**
 * Orders the syllabus in one guarded change: every module and lecture of the learning, in order, at the revisions the
 * author read. A list that leaves out or adds an item, or names a stale revision, is a conflict.
 */
route('PUT', '/learnings/:id/syllabus', 'learning.author', author, requestBodyLimit(syllabusBodyBytes), async c => {
  const id = param(c, 'id')
  const order = await parsed(c, syllabusBody)
  const store = authoring(c)
  const syllabus = await store.orderSyllabus(id, order)
  return syllabus ? c.json(syllabus) : refused(c, () => store.state('learning', id))
})

/**
 * Publishing and withdrawing a staff learning's parts, each answered with the item as the editor lists it (a lecture
 * with its learning's modules, whose `removable` it may change); an own learning has
 * nothing to publish. Publishing is a person's decision, so these routes declare no agent access. A lecture is published
 * only with every clip of its lesson's narration prepared (`POST /lectures/:id/narration`, in rounds) when the site has a
 * speech provider, and is refused as `narration_incomplete` with the clips that `remaining` until then; a site without
 * speech publishes without narration.
 */
function statusRoute(path: string, kind: 'learning' | 'module' | 'lecture' | 'guide') {
  route('PATCH', path, 'learning.author', size, async c => {
    const id = param(c, 'id')
    const { revision, action } = await parsed(c, publicationBody)
    const store = authoring(c)
    const publish = action === 'publish'
    const narration = kind === 'lecture' && publish ? await new LectureNarration(c, id).needed(revision) : undefined
    if (narration?.missing) return fail(c, 'narration_incomplete', 409, { remaining: narration.missing })
    const changed = narration !== null && await store.setPublished(kind, id, revision, publish, narration?.clips)
    if (changed) return c.json(changed)
    // An unpublished change the author may publish that is still at that revision names what it may no longer use.
    return refused(c, () => store.state(kind, id),
      item => action === 'publish' && item.revision === revision && item.publishedRevision !== revision && item.canPublish)
  })
}
statusRoute('/learnings/:id', 'learning')
statusRoute('/modules/:id', 'module')
statusRoute('/lectures/:id', 'lecture')
statusRoute('/learnings/:id/guide', 'guide')

for (const kind of ['learning', 'module', 'lecture'] as const) {
  route('DELETE', `/${kind}s/:id`, 'learning.author', async c => {
    const id = param(c, 'id')
    const store = authoring(c)
    if (await store.remove(kind, id)) return c.body(null, 204)
    // An item in the author's reach that is not removable: something learners see still depends on it.
    return refused(c, () => store.state(kind, id))
  })
}

route('PUT', '/modules/:id', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const { learningId, revision, ...input } = await parsed(c, moduleBody)
  const store = authoring(c)
  const module = await store.saveModule(id, learningId, input, revision)
  if (module) return c.json({ module })
  if (revision === null && await store.exceedsSyllabus(learningId, 1, 0)) return fail(c, 'syllabus_limit', 409)
  return refused(c, () => store.state('module', id))
})

// The lecture draft with its lesson's header and first page of pages; `GET /lectures/:id/lesson` reads the rest.
route('GET', '/lectures/:id', 'learning.author', read, async c => {
  const lecture = await authoring(c).lecture(param(c, 'id'))
  return lecture ? c.json(lecture satisfies LectureDraftRead) : notFound(c)
})

route('PUT', '/lectures/:id', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const body = await parsed(c, lectureBody)
  const input = { title: body.title, objectives: body.objectives, references: body.references, practice: body.practice, announced: body.announced }
  const store = authoring(c)
  const saved = await store.saveLecture(id, body.learningId, input,
    body.revision === null ? { moduleId: body.moduleId } : { revision: body.revision })
  if (saved) return c.json(saved satisfies LectureChange)
  if (body.revision === null) {
    if (await store.exceedsSyllabus(body.learningId, 0, 1)) return fail(c, 'syllabus_limit', 409)
    // The learning is in reach, but the new lecture names what it may not use, or a module outside the learning.
    if (!await store.state('lecture', id) && await store.learningOf('learning', body.learningId)) return fail(c, 'learning_sources_changed', 409)
  }
  return refused(c, () => store.state('lecture', id), atRevision(body.revision))
})

/**
 * The files authors add to a lecture's lesson, images and animations: uploaded, or images generated with the site's image
 * provider (an author also granted image generation), and served to its authors and to learners who can open the
 * published lecture.
 */
route('PUT', '/lectures/:id/media/:media', 'learning.author', author, wholeUpload, c =>
  new LectureMedia(c, param(c, 'id'), fileUse).upload(param(c, 'media')))

route('POST', '/lectures/:id/media', 'learning.author', author, async c => {
  const { prompt } = await parsed(c, lectureImageBody, { details: true })
  return new LectureMedia(c, param(c, 'id'), fileUse).generate(prompt)
})

route('GET', '/lectures/:id/media/:media', 'session', read, c =>
  new LectureMedia(c, param(c, 'id'), fileUse).serve(param(c, 'media')))

route('PUT', '/learnings/:id/guide', 'learning.author', size, async c => {
  const id = param(c, 'id')
  const { instructions, revision } = await parsed(c, guideBody)
  const store = authoring(c)
  const guide = await store.saveGuide(id, instructions, revision)
  if (guide) return c.json({ guide })
  return refused(c, () => store.state('guide', id))
})

/** A page of the questions of a practice set release in the learning's collection, for a lecture's checkpoint. */
route('GET', '/learnings/:id/questions', 'learning.author', read, async c => {
  const id = param(c, 'id')
  const store = authoring(c)
  const page = await store.questions(id,
    { slug: parseValue(idField, c.req.query('slug')), version: numberParam(c.req.query('version'), 1) }, positionCursor(c.req.query('cursor')))
  // An author who cannot read the learning learns nothing about its collection's sets, not even that a set is empty.
  return page.questions.length || await store.learningOf('learning', id) ? c.json(page satisfies ReleaseQuestionPage) : notFound(c)
})

/** A page of the sections of a published material of the learning's collection, at that revision, for citing one. */
route('GET', '/learnings/:id/materials/:materialId/revisions/:revision/sections', 'learning.author', async c => {
  const page = await authoring(c).materialSections(param(c, 'id'), param(c, 'materialId'), numberParam(c.req.param('revision'), 0), positionCursor(c.req.query('cursor')))
  return page ? c.json(page satisfies MaterialSectionPage) : notFound(c)
})

/** A narration clip of the lecture, for its authors and for learners who can read the published lecture. */
route('GET', '/lectures/:id/narration/:clip', 'session', c =>
  new LectureNarration(c, param(c, 'id')).serve(parseValue(clipField, c.req.param('clip'))))
