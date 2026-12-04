import { Hono } from 'hono'
import { canvasLimits } from '../../../packages/shared/src/learning-canvas'
import { readCanvasItems } from './canvas-content'
import { bodyLimit } from 'hono/body-limit'
import { hostedRoute, reauthorize } from './authorization'
import { badRequest, integer, payload, textField, uuid, type App } from './http'
import { PersonalLearningRepository } from './personal-learning-repository'
import { LearningRepository } from './learning-repository'
import { CanvasTutorRepository, changeCanvasTutorOutput } from './canvas-tutor'
import { exportLearning } from './learning-export'
import { playLessonMedia } from './lesson-media'
import { speechLimit, transcribeTutorQuestion } from './tutor-speech'

export const learningRoutes = new Hono<App>()
const route = hostedRoute(learningRoutes)
const size = bodyLimit({ maxSize: 64 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })

route('GET', '/', 'learning.home', async c => {
  const [collections, personalSpaces] = await Promise.all([new LearningRepository(c).list(), new PersonalLearningRepository(c).list()])
  return c.json({ collections, personalSpaces })
})

route('GET', '/export', 'session', async c => {
  const query = c.req.query('cursor')
  const cursor = query === undefined ? '' : textField(query, /^(?:(?:space|source|canvas|lesson_canvas|space_note|progress|session):[a-f0-9-]{36}|session_question:[a-f0-9-]{36}:\d{16})$/i)
  const page = await exportLearning(c, cursor)
  if (!page.records.length) {
    const access = await reauthorize(c, 'session')
    if (access.response) return access.response
  }
  return c.json(page)
})

route('GET', '/lessons/:id', 'learning.read', async c => {
  const lesson = await new LearningRepository(c).read(textField(c.req.param('id'), uuid))
  return lesson ? c.json({ lesson }) : c.json({ error: 'not_found' }, 404)
})

route('GET', '/lessons/:id/media/:media', 'learning.read', async c => {
  const id = textField(c.req.param('id'), uuid)
  const media = textField(c.req.param('media'), uuid)
  const revision = integer(Number(textField(c.req.query('revision'), /^\d+$/)), 0)
  return await new LearningRepository(c).canPlayMedia(id, media, revision)
    ? playLessonMedia(c, id, media) : c.json({ error: 'not_found' }, 404)
})

route('POST', '/lessons/:id/transcribe', 'ai.lesson_explain', speechLimit, c => {
  const id = textField(c.req.param('id'), uuid)
  const learning = new LearningRepository(c)
  return transcribeTutorQuestion(c, async () => !!await learning.lessonTeaching(id))
})

route('PUT', '/lessons/:id/progress', 'learning.read', size, async c => {
  const id = textField(c.req.param('id'), uuid)
  const { revision, completed } = await payload(c)
  if (typeof completed !== 'boolean') return badRequest()
  const learning = new LearningRepository(c)
  if (await learning.progress(id, integer(revision, 0), completed)) return c.body(null, 204)
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  return await learning.read(id) ? c.json({ error: 'lesson_changed' }, 409) : c.json({ error: 'not_found' }, 404)
})

route('GET', '/spaces/:id', 'learning.read', async c => {
  const space = await new LearningRepository(c).space(textField(c.req.param('id'), uuid))
  return space ? c.json({ space }) : c.json({ error: 'not_found' }, 404)
})

const canvasBodySize = bodyLimit({ maxSize: 256 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })

route('GET', '/lessons/:id/canvas', 'learning.read', async c => {
  const id = textField(c.req.param('id'), uuid)
  const canvas = await new LearningRepository(c).canvas(id)
  return canvas ? c.json({ canvas: await new CanvasTutorRepository(c, 'lesson', id).project(canvas) }) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/lessons/:id/canvas', 'learning.read', canvasBodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const items = readCanvasItems(body.items)
  const revision = body.revision === null ? null : integer(body.revision, 0)
  const learning = new LearningRepository(c)
  const canvas = await learning.saveCanvas(id, items, revision)
  if (canvas) return c.json({ canvas: await new CanvasTutorRepository(c, 'lesson', id).project(canvas) })
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  const current = await learning.canvas(id)
  return current ? c.json({ canvas: current, error: 'canvas_changed' }, 409) : c.json({ error: 'not_found' }, 404)
})

route(['PUT', 'PATCH', 'DELETE'], '/lessons/:id/canvas/tutor/:output/:action', 'learning.read', size, async c => {
  const id = textField(c.req.param('id'), uuid)
  const learning = new LearningRepository(c)
  return changeCanvasTutorOutput(c, 'lesson', id, () => learning.canvas(id))
})
