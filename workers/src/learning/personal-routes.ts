import { Hono } from 'hono'
import { personalLearningLimits, requestBodyLimits, studyMaterialLimits } from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { readCanvasItems } from '../tutor/canvas'
import { CanvasTutorRepository, changeCanvasTutorOutput } from './canvas-tutor'
import { badRequest, fields, integer, payload, textField, trimmedText, uuid, type App, requestBodyLimit, type RequestContext } from '../platform/http'
import { speechLimit, transcribeTutorQuestion } from '../tutor/speech'
import { PersonalLearningRepository } from './personal-repository'
import { studyPassagePage } from '../tutor/passage-page'

export const personalLearningRoutes = new Hono<App>()
const route = hostedRoute(personalLearningRoutes)
const small = requestBodyLimit(requestBodyLimits.personal)
const notFound = (c: RequestContext) => c.json({ error: 'not_found' }, 404)


route('PUT', '/spaces/:id', 'personal.use', small, async c => {
  const id = textField(c.req.param('id'), uuid)
  const title = trimmedText((await payload(c)).title, personalLearningLimits.title)
  const personal = new PersonalLearningRepository(c)
  const space = await personal.createSpace(id, title) ?? await personal.readSpace(id)
  if (space) return c.json({ space: { id: space.id, title: space.title } })
  return await personal.atSpaceLimit() ? c.json({ error: 'space_limit' }, 409) : notFound(c)
})

route('PATCH', '/spaces/:id', 'personal.use', small, async c => {
  const id = textField(c.req.param('id'), uuid)
  const title = trimmedText((await payload(c)).title, personalLearningLimits.title)
  const space = await new PersonalLearningRepository(c).renameSpace(id, title)
  return space ? c.json({ space }) : notFound(c)
})

route('DELETE', '/spaces/:id', 'personal.use', async c => {
  const removed = await new PersonalLearningRepository(c).removeSpace(textField(c.req.param('id'), uuid))
  return removed ? c.body(null, 204) : notFound(c)
})

route('GET', '/spaces/:id', 'personal.use', async c => {
  const id = textField(c.req.param('id'), uuid)
  const personal = new PersonalLearningRepository(c)
  const space = await personal.readSpace(id)
  return space ? c.json({ space }) : notFound(c)
})

route('PUT', '/spaces/:id/topics/:topicId', 'personal.use', async c => {
  const personal = new PersonalLearningRepository(c)
  const id = textField(c.req.param('id'), uuid)
  const topicId = textField(c.req.param('topicId'), uuid)
  if (await personal.linkTopic(id, topicId)) return c.body(null, 204)
  const space = await personal.readSpace(id)
  if (space?.topicIds.includes(topicId)) return c.body(null, 204)
  return space && space.topicIds.length >= personalLearningLimits.topics ? c.json({ error: 'topic_limit' }, 409) : notFound(c)
})

route('DELETE', '/spaces/:id/topics/:topicId', 'personal.use', async c => {
  const changed = await new PersonalLearningRepository(c).unlinkTopic(textField(c.req.param('id'), uuid), textField(c.req.param('topicId'), uuid))
  return changed ? c.body(null, 204) : notFound(c)
})

route('PUT', '/spaces/:id/sources/:sourceId', 'personal.use', requestBodyLimit(requestBodyLimits.personalSource), async c => {
  const id = textField(c.req.param('id'), uuid)
  const sourceId = textField(c.req.param('sourceId'), uuid)
  const input = await payload(c)
  const title = trimmedText(input.title, studyMaterialLimits.title)
  if (!Array.isArray(input.sections) || !input.sections.length || input.sections.length > studyMaterialLimits.sections) return badRequest()
  const sections = input.sections.map(value => {
    const section = fields(value)
    return { id: crypto.randomUUID(), locator: trimmedText(section.locator, studyMaterialLimits.locator, true), text: trimmedText(section.text, studyMaterialLimits.text) }
  })
  if (sections.reduce((sum, section) => sum + section.text.length, 0) > studyMaterialLimits.text) return badRequest()
  const personal = new PersonalLearningRepository(c)
  if (await personal.addSource(id, sourceId, { title, sections })) return c.body(null, 204)
  const space = await personal.readSpace(id)
  if (space?.sources.some(source => source.id === sourceId)) return c.body(null, 204)
  return space && space.sources.length >= personalLearningLimits.materials ? c.json({ error: 'source_limit' }, 409) : notFound(c)
})

route('DELETE', '/spaces/:id/sources/:sourceId', 'personal.use', async c => {
  const changed = await new PersonalLearningRepository(c).removeSource(textField(c.req.param('id'), uuid), textField(c.req.param('sourceId'), uuid))
  return changed ? c.body(null, 204) : notFound(c)
})

route('GET', '/spaces/:id/sources/:sourceId', 'personal.use', async c => {
  const source = await new PersonalLearningRepository(c).source(textField(c.req.param('id'), uuid), textField(c.req.param('sourceId'), uuid))
  return source ? c.json({ source }) : notFound(c)
})

route('GET', '/spaces/:id/sources/:sourceId/passages/:position', 'personal.use', async c => {
  const position = integer(Number(textField(c.req.param('position'), /^\d+$/)), 0)
  const source = await new PersonalLearningRepository(c).citedPassage(textField(c.req.param('id'), uuid),
    textField(c.req.param('sourceId'), uuid), position, textField(c.req.query('version'), uuid))
  return source ? c.html(studyPassagePage(source)) : notFound(c)
})

route('PUT', '/spaces/:id/canvases/:canvasId', 'personal.use', small, async c => {
  const id = textField(c.req.param('id'), uuid)
  const canvasId = textField(c.req.param('canvasId'), uuid)
  const title = trimmedText((await payload(c)).title, personalLearningLimits.title)
  const personal = new PersonalLearningRepository(c)
  const canvas = await personal.createCanvas(id, canvasId, title)
  if (canvas) return c.json({ details: canvas })
  const existing = await personal.canvas(canvasId)
  if (existing) return existing.details.spaceId === id ? c.json({ details: existing.details }) : notFound(c)
  const space = await personal.readSpace(id)
  return space && space.canvases.length >= personalLearningLimits.canvases ? c.json({ error: 'canvas_limit' }, 409) : notFound(c)
})

route('GET', '/canvases/:id', 'personal.use', async c => {
  const id = textField(c.req.param('id'), uuid)
  const result = await new PersonalLearningRepository(c).canvas(id)
  return result ? c.json({ ...result, canvas: await new CanvasTutorRepository(c, 'personal', id).project(result.canvas) }) : notFound(c)
})

route('DELETE', '/canvases/:id', 'personal.use', async c => {
  const removed = await new PersonalLearningRepository(c).removeCanvas(textField(c.req.param('id'), uuid))
  return removed ? c.body(null, 204) : notFound(c)
})

route('PATCH', '/canvases/:id', 'personal.use', small, async c => {
  const id = textField(c.req.param('id'), uuid)
  const { title, goal, detailsRevision } = await payload(c)
  const personal = new PersonalLearningRepository(c)
  const details = await personal.saveDetails(id, integer(detailsRevision, 0), trimmedText(title, personalLearningLimits.title), trimmedText(goal, personalLearningLimits.goal, true))
  if (details) return c.json({ details })
  return await personal.canvas(id) ? c.json({ error: 'details_changed' }, 409) : notFound(c)
})

route('PUT', '/canvases/:id', 'personal.use', requestBodyLimit(requestBodyLimits.canvas), async c => {
  const id = textField(c.req.param('id'), uuid)
  const { revision, items } = await payload(c)
  const personal = new PersonalLearningRepository(c)
  const canvas = await personal.saveCanvas(id, integer(revision, 0), readCanvasItems(items))
  if (canvas) return c.json({ canvas: await new CanvasTutorRepository(c, 'personal', id).project(canvas) })
  const access = await reauthorize(c, 'personal.use')
  if (access.response) return access.response
  const current = await personal.canvas(id)
  return current ? c.json({ canvas: current.canvas, error: 'canvas_changed' }, 409) : notFound(c)
})

route(['PUT', 'PATCH', 'DELETE'], '/canvases/:id/tutor/:output/:action', 'personal.use', small, async c => {
  const id = textField(c.req.param('id'), uuid)
  const personal = new PersonalLearningRepository(c)
  return changeCanvasTutorOutput(c, 'personal', id, async () => (await personal.canvas(id))?.canvas ?? null)
})

route('POST', '/canvases/:id/transcribe', 'ai.personal_explain', speechLimit, c => {
  const id = textField(c.req.param('id'), uuid)
  const repository = new PersonalLearningRepository(c)
  return transcribeTutorQuestion(c, async () => !!await repository.canvas(id))
})
