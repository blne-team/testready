import { Hono } from 'hono'
import { z } from 'zod'
import { practiceAnswerLimit, requestBodyLimits } from '@testready/shared'
import { CatalogRepository } from '../catalog/repository'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { contentLanguage } from '../platform/site-languages'
import { applyCommand } from './attempts'
import { judgeShortAnswer } from '../catalog/grading'
import { PracticeRepository } from './repository'
import { idField, idParam, keysetCursor, parsed, revisionField, trimmedField } from '../platform/request'

export const practiceRoutes = new Hono<App>()
const route = hostedRoute(practiceRoutes)

route('GET', '/catalog/sets', 'practice.read', async c => c.json({ sets: await new CatalogRepository(c).list() }))

const store = (c: RequestContext) => new PracticeRepository(c)
const payloadLimit = requestBodyLimit(requestBodyLimits.practice)

/** Starts an attempt at a practice set's release, from a lecture's checkpoint when `lectureId` names it. */
const startBody = z.strictObject({ slug: idField, version: z.number().int().min(1), lectureId: idField.optional() })
const commandBody = z.strictObject({
  expectedRevision: revisionField,
  mutationId: idField,
  action: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('answer'), questionId: idField, option: trimmedField(practiceAnswerLimit) }),
    z.strictObject({ type: z.literal('move'), position: z.number().int().min(0) }),
    z.strictObject({ type: z.literal('finish') }),
  ]),
})

route('GET', '/practice/attempts', 'session', async c => c.json(await store(c).list(keysetCursor(c.req.query('cursor')))))
route('GET', '/practice/export', 'session', async c => c.json(await store(c).export(keysetCursor(c.req.query('cursor')))))

route('PUT', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = idParam(c, 'id')
  const { slug, version, lectureId } = await parsed(c, startBody)
  const attempts = store(c)
  let attempt = await attempts.load(id)
  if (!attempt) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return c.json({ error: 'rate_limited' }, 429)
    await attempts.start(id, { slug, version }, lectureId ?? null)
    attempt = await attempts.load(id)
  }
  if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
  if (attempt.set.slug !== slug || attempt.set.version !== version) return c.json({ error: 'attempt_conflict' }, 409)
  return c.json({ attempt })
})

route('GET', '/practice/attempts/:id', 'practice.read', async c => {
  const attempt = await store(c).load(idParam(c, 'id'), true)
  return attempt ? c.json({ attempt }) : c.json({ error: 'attempt_not_found' }, 404)
})

route('PATCH', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = idParam(c, 'id')
  const command = await parsed(c, commandBody)
  const { status, ...result } = await applyCommand(store(c), id, command, async input =>
    judgeShortAnswer(c.env, c.get('actor').id, (await contentLanguage(c.env.DB)).name, input))
  if (status === 200) return c.json(result, status)
  // A command that did not apply may have lost access while it was graded; that answers first.
  return (await reauthorize(c, 'practice.write')).response ?? c.json(result, status)
})
