import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { findLocale } from '../../../packages/shared/src/locales'
import { draftQuestionLimits, practiceAnswerLimit, type AttemptCommand, type CatalogVersion } from '../../../packages/shared/src/saas'
import { learnerModel } from '../ai/access'
import { CatalogRepository } from '../catalog/repository'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, identifier, integer, payload, textField, uuid, type App, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { applyCommand } from './attempts'
import { gradeAnswer } from './grader'
import { PracticeRepository } from './repository'

export const practiceRoutes = new Hono<App>()
const route = hostedRoute(practiceRoutes)

route('GET', '/catalog/sets', 'practice.read', async c =>
  c.json({ sets: await new CatalogRepository(c.env.DB).list(c.get('actor').id, getCookie(c, SESSION_COOKIE)!) }))


const store = (c: RequestContext) => new PracticeRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
const payloadLimit = bodyLimit({ maxSize: 16 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })

function readCursor(cursor: string | undefined) {
  if (cursor === undefined) return null
  const [updatedAt, id, ...extra] = cursor.split(':')
  if (extra.length || !updatedAt || !/^\d{1,16}$/.test(updatedAt)) badRequest()
  return { updatedAt: integer(Number(updatedAt), 0), id: textField(id, uuid) }
}

route('GET', '/practice/attempts', 'session', async c => c.json(await store(c).list(readCursor(c.req.query('cursor')))))
route('GET', '/practice/export', 'session', async c => c.json(await store(c).export(readCursor(c.req.query('cursor')))))

route('PUT', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const version: CatalogVersion = {
    slug: textField(body.slug, identifier), version: integer(body.version, 1), locale: textField(body.locale, identifier),
  }
  const attempts = store(c)
  let attempt = await attempts.load(id)
  if (!attempt) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return c.json({ error: 'rate_limited' }, 429)
    await attempts.start(id, version)
    attempt = await attempts.load(id)
  }
  if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
  if (attempt.set.slug !== version.slug || attempt.set.version !== version.version || attempt.set.locale !== version.locale) {
    return c.json({ error: 'attempt_conflict' }, 409)
  }
  return c.json({ attempt })
})

route('GET', '/practice/attempts/:id', 'practice.read', async c => {
  const attempt = await store(c).load(textField(c.req.param('id'), uuid), true)
  return attempt ? c.json({ attempt }) : c.json({ error: 'attempt_not_found' }, 404)
})

route('PATCH', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const expectedRevision = integer(body.expectedRevision, 0)
  const mutationId = textField(body.mutationId, uuid)
  const raw = body.action as Record<string, unknown> | undefined
  let action: AttemptCommand['action']
  switch (raw?.type) {
    case 'answer': {
      const option = typeof raw.option === 'string' ? raw.option.trim() : ''
      if (!option || option.length > practiceAnswerLimit) return badRequest()
      action = { type: 'answer', questionId: textField(raw.questionId, identifier), option }
      break
    }
    case 'move':
      action = { type: 'move', position: integer(raw.position, 0) }
      break
    case 'finish':
      action = { type: 'finish' }
      break
    default:
      badRequest()
  }
  const attempts = store(c)
  const { status, ...result } = await applyCommand(attempts, id, { expectedRevision, mutationId, action }, async ({ locale, ...input }) => {
    const { complete, error } = await learnerModel(c.env, c.get('actor').id)
    if (error) return error
    if (action.type !== 'answer' || !(await attempts.answerKey(id, action.questionId))) return 'not_allowed'
    const verdict = await gradeAnswer(complete, {
      ...input, language: findLocale(locale)?.name ?? locale,
    })
    return { correct: verdict.correct, aiFeedback: verdict.feedback.slice(0, draftQuestionLimits.analysis) }
  })
  const authorization = await reauthorize(c, 'practice.write')
  if (!authorization.account) return authorization.response
  if ('attempt' in result && result.attempt) {
    const attempt = await attempts.load(id)
    if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
    return c.json({ ...result, attempt }, status)
  }
  return c.json(result, status)
})
