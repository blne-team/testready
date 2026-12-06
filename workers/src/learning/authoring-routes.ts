import { Hono } from 'hono'
import { z } from 'zod'
import { narrationClip, requestBodyLimits, type LectureChange } from '@testready/shared'
import { hostedRoute, reauthorize, type RouteOptions } from '../platform/authorization'
import { requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { serveMaterialDocument } from '../catalog/material-documents'
import { LearningAuthoring } from './authoring'
import { guideBody, learningBody, lectureBody, lectureCanvasBody, moduleBody, publicationBody, lectureImageBody, syllabusBody } from './authoring-input'
import { LectureImages, lectureImageUpload } from './lecture-images'
import { LectureNarration, unprepared } from './lecture-narration'
import { recordingUploadLimit, playRecording, storeRecording } from './lecture-recording'
import { idField, idParam as param, notFound, numberParam, parsed, parseValue } from '../platform/request'

/**
 * One authoring API for staff learnings and learners' own learnings; `LearningAuthoring` decides who may do what in SQL.
 * AI planning and deck authoring are served by `composingRoutes`, mounted beside it.
 */
export const authoringRoutes = new Hono<App>()
const route = hostedRoute(authoringRoutes)
/** The routes the MCP tools call, open to agents reading or authoring; every other route here is for people only. */
const read: RouteOptions = { agent: 'learning:read' }
const author: RouteOptions = { agent: 'learning:author' }
const size = requestBodyLimit(requestBodyLimits.learning)
const canvasSize = requestBodyLimit(requestBodyLimits.canvas)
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
  return c.json({ error: sourcesChanged(current) ? 'learning_sources_changed' : 'management_conflict' }, 409)
}
/** The item was at revision `expected` (null for one not made yet) when the author read it, and still is. */
export const atRevision = (expected: number | null) => (item: ItemState) => item.revision === expected

route('GET', '/collections/:id/learnings', 'content.read', read, async c => {
  return c.json({ learnings: await authoring(c).collectionLearnings(param(c, 'id')) })
})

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
  return body.owned && await store.atOwnLimit() ? c.json({ error: 'learning_limit' }, 409) : notFound(c)
})

route('GET', '/learnings/:id', 'learning.author', read, async c => {
  const workspace = await authoring(c).workspace(param(c, 'id'))
  return workspace ? c.json({ workspace }) : notFound(c)
})

/**
 * Orders the syllabus in one guarded change: every module and lecture of the learning, in order, at the revisions the
 * author read. A list that leaves out or adds an item, or names a stale revision, is a conflict.
 */
route('PUT', '/learnings/:id/syllabus', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const order = await parsed(c, syllabusBody)
  const store = authoring(c)
  const syllabus = await store.orderSyllabus(id, order)
  return syllabus ? c.json(syllabus) : refused(c, () => store.state('learning', id))
})

/**
 * Publishing and withdrawing a staff learning's parts, each answered with the item as the editor lists it (a lecture as
 * its whole draft, with its narration, and its learning's modules, whose `removable` it may change); an own learning has
 * nothing to publish. Publishing is a
 * person's decision, so these routes declare no agent access. A lecture is published with its deck's narration prepared
 * when the site has a speech provider; a provider failure leaves it unpublished.
 */
function statusRoute(path: string, kind: 'learning' | 'module' | 'lecture' | 'guide') {
  route('PATCH', path, 'learning.author', size, async c => {
    const id = param(c, 'id')
    const { revision, action } = await parsed(c, publicationBody)
    const store = authoring(c)
    if (kind === 'lecture' && action === 'publish') {
      // Nothing is synthesized for a lecture publishing would refuse, which the publication then refuses; a site without
      // speech publishes without narration.
      const prepared = await new LectureNarration(c, id).prepare('publish', revision)
      if (prepared === 'rate_limited' || prepared === 'narration_failed') return unprepared(c, prepared)
    }
    const changed = await store.setPublished(kind, id, revision, action === 'publish')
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
  if (revision === null && await store.exceedsSyllabus(learningId, 1, 0)) return c.json({ error: 'syllabus_limit' }, 409)
  return refused(c, () => store.state('module', id))
})

route('GET', '/lectures/:id', 'learning.author', read, async c => {
  const lecture = await authoring(c).lecture(param(c, 'id'))
  return lecture ? c.json({ lecture }) : notFound(c)
})

route('PUT', '/lectures/:id', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const body = await parsed(c, lectureBody)
  const input = { title: body.title, objectives: body.objectives, references: body.references, links: body.links, practice: body.practice }
  const store = authoring(c)
  const saved = await store.saveLecture(id, body.learningId, input,
    body.revision === null ? { moduleId: body.moduleId } : { media: body.media, revision: body.revision })
  if (saved) return c.json(saved satisfies LectureChange)
  if (body.revision === null) {
    if (await store.exceedsSyllabus(body.learningId, 0, 1)) return c.json({ error: 'syllabus_limit' }, 409)
    // The learning is in reach, but the new lecture names what it may not use, or a module outside the learning.
    if (!await store.state('lecture', id) && await store.learningOf('learning', body.learningId)) return c.json({ error: 'learning_sources_changed' }, 409)
  }
  return refused(c, () => store.state('lecture', id), atRevision(body.revision))
})

/** Saves the lecture canvas at the revision its author read, exactly as a learner saves their board. */
route('PUT', '/lectures/:id/canvas', 'learning.author', canvasSize, async c => {
  const id = param(c, 'id')
  const { revision, items } = await parsed(c, lectureCanvasBody)
  const store = authoring(c)
  const canvas = await store.saveLectureCanvas(id, items, revision)
  if (canvas) return c.json({ canvas })
  const access = await reauthorize(c, 'learning.author')
  if (access.response) return access.response
  const current = await store.lecture(id)
  if (!current) return notFound(c)
  return current.revision === revision ? c.json({ error: 'learning_sources_changed' }, 409)
    : c.json({ error: 'canvas_changed', canvas: { revision: current.revision, items: current.items } }, 409)
})

route('PUT', '/lectures/:id/media', 'learning.author', recordingUploadLimit, async c => {
  const id = param(c, 'id')
  const at = numberParam(c.req.query('revision'), 0)
  const store = authoring(c)
  if (!await store.canAttachMedia(id)) return notFound(c)
  return storeRecording(c, id, async media => {
    const lecture = await store.attachMedia(id, at, media)
    return lecture && { lecture }
  })
})

// Removing a recording is its own action, for people only: saving a lecture's details never removes it.
route('DELETE', '/lectures/:id/media', 'learning.author', async c => {
  const id = param(c, 'id')
  const expected = numberParam(c.req.query('revision'), 0)
  const store = authoring(c)
  const lecture = await store.removeMedia(id, expected)
  return lecture ? c.json({ lecture }) : refused(c, () => store.state('lecture', id), atRevision(expected))
})

route('GET', '/lectures/:id/media/:media', 'learning.author', async c => {
  const id = param(c, 'id')
  const media = param(c, 'media')
  return await authoring(c).playsMedia(id, media) ? playRecording(c, id, media) : notFound(c)
})

/**
 * The images authors add to a lecture's canvas and deck: uploaded, or generated with the site's image provider (an author
 * also granted image generation), and served to its authors and to learners who can open the published lecture.
 */
route('PUT', '/lectures/:id/images/:image', 'learning.author', lectureImageUpload, c =>
  new LectureImages(c, param(c, 'id')).upload(param(c, 'image')))

route('POST', '/lectures/:id/images', 'learning.author', author, async c => {
  const { prompt } = await parsed(c, lectureImageBody, { details: true })
  return new LectureImages(c, param(c, 'id')).generate(prompt)
})

route('GET', '/lectures/:id/images/:image', 'session', c =>
  new LectureImages(c, param(c, 'id')).serve(param(c, 'image')))

route('PUT', '/learnings/:id/guide', 'learning.author', size, async c => {
  const id = param(c, 'id')
  const { instructions, revision } = await parsed(c, guideBody)
  const store = authoring(c)
  const guide = await store.saveGuide(id, instructions, revision)
  if (guide) return c.json({ guide })
  return refused(c, () => store.state('guide', id))
})

route('GET', '/learnings/:id/questions', 'learning.author', read, async c => {
  const id = param(c, 'id')
  const store = authoring(c)
  const questions = await store.questions(id,
    { slug: parseValue(idField, c.req.query('slug')), version: numberParam(c.req.query('version'), 1) })
  // An author who cannot read the learning learns nothing about its collection's sets, not even that a set is empty.
  return questions.length || await store.learningOf('learning', id) ? c.json({ questions }) : notFound(c)
})

/** The document a slides player on one of the learning's lectures shows, for its authors while they edit. */
route('GET', '/learnings/:id/documents/:material/:revision', 'learning.author', async c => {
  const material = param(c, 'material')
  const document = await authoring(c).document(param(c, 'id'), material, numberParam(c.req.param('revision'), 0))
  return document ? serveMaterialDocument(c, material, document) : notFound(c)
})

/** A narration clip of the lecture, for its authors and for learners who can read the published lecture. */
route('GET', '/lectures/:id/narration/:clip', 'session', c =>
  new LectureNarration(c, param(c, 'id')).serve(parseValue(clipField, c.req.param('clip'))))
