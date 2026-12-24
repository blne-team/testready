import { Hono } from 'hono'
import { z } from 'zod'
import { answerBodyBytes, itemResponse, lessonId, practiceModes, type AttemptCommand, type AttemptStart } from '@testready/shared'
import { memberOf } from '../access/access'
import { organizationRoute } from '../access/routes'
import { writtenAnswerJudge } from '../catalog/grading'
import { digest } from '../platform/digest'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { idField, idParam as param, keysetCursor, notFound, parsed, positionCursor, revisionField, sortCursor } from '../platform/request'
import { applyCommand } from './attempts'
import { mistakeCursorSize, Mistakes } from './mistakes'
import { PracticeOffers } from './offers'
import { originOf, type StartRefusal } from './origins'
import { Attempts } from './repository'

/** Practice, exams and mistakes, for the person themself: no agent may practise for them or read how they did. */
export const practiceRoutes = new Hono<App>()
const at = organizationRoute(practiceRoutes)
const route = (method: Parameters<typeof at>[0], path: string, ...handlers: Parameters<typeof at>[4][]) => at(method, path, 'member', 'organization', ...handlers)
const attempts = (c: RequestContext) => new Attempts(c.get('scope'))
const offers = (c: RequestContext) => new PracticeOffers(c.get('scope'))

const count = z.int().min(1).optional()
const startBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('set'), setId: idField, mode: z.enum(practiceModes), count }),
  z.strictObject({ kind: z.literal('checkpoint'), lectureId: idField }),
  z.strictObject({ kind: z.literal('mistakes'), learningId: idField, count }),
  z.strictObject({ kind: z.literal('exam'), examId: idField, revision: revisionField }),
]) satisfies z.ZodType<AttemptStart>
const commandBody = z.strictObject({
  expectedRevision: revisionField, mutationId: idField,
  action: z.discriminatedUnion('type', [
    // A practice set's question by its id, or a lesson's question stop by its object's id.
    z.strictObject({ type: z.literal('answer'), questionId: z.union([idField, lessonId]), response: itemResponse }),
    z.strictObject({ type: z.literal('move'), position: z.int().min(0) }),
    z.strictObject({ type: z.literal('finish') }),
  ]),
}) satisfies z.ZodType<AttemptCommand>
const refusalStatus = { sign_in_required: 401, not_allowed: 403, not_found: 404, no_mistakes: 409, exam_changed: 409 } as const satisfies Record<StartRefusal, number>

route('GET', '/practice/sets', async c => c.json(await offers(c).sets(sortCursor(c.req.query('cursor'), 5))))
route('GET', '/practice/sets/:id', async c => {
  const set = await offers(c).set(param(c, 'id'))
  return set ? c.json({ set }) : notFound(c)
})
route('GET', '/practice/exams', async c => c.json(await offers(c).exams(sortCursor(c.req.query('cursor'), 5))))
route('GET', '/learnings/:id/mistakes', async c => {
  const page = await new Mistakes(c.get('scope')).inLearning(param(c, 'id'), sortCursor(c.req.query('cursor'), mistakeCursorSize))
  return page ? c.json(page) : notFound(c)
})

route('GET', '/practice/attempts', async c => c.json(await attempts(c).list(keysetCursor(c.req.query('cursor')))))
route('GET', '/practice/attempts/:id', async c => {
  const saved = await attempts(c).load(param(c, 'id'))
  return saved ? c.json({ attempt: saved.attempt }) : notFound(c)
})
/** Starts an attempt under the id the browser chose. The same start again answers the attempt, and does not count as another. */
route('PUT', '/practice/attempts/:id', async c => {
  const id = param(c, 'id')
  const start = await parsed(c, startBody)
  const started = await digest(JSON.stringify(start))
  const store = attempts(c)
  let saved = await store.load(id)
  if (!saved) {
    const scope = c.get('scope')
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: (await memberOf(scope))! })
    if (!success) return fail(c, 'rate_limited', 429)
    const origin = originOf(scope, start)
    await origin.begin(id, started)
    saved = await store.load(id)
    if (!saved) {
      const refusal = await origin.refusal()
      return fail(c, refusal, refusalStatus[refusal])
    }
  }
  return saved.startDigest === started ? c.json({ attempt: saved.attempt }) : fail(c, 'attempt_conflict', 409, { current: saved.attempt })
})
route('PATCH', '/practice/attempts/:id', requestBodyLimit(answerBodyBytes), async c => {
  const command = await parsed(c, commandBody)
  const result = await applyCommand(attempts(c), param(c, 'id'), command, writtenAnswerJudge(c.env, (await memberOf(c.get('scope')))!))
  return 'error' in result ? fail(c, result.error, result.status, result.current ? { current: result.current } : {}) : c.json({ attempt: result.attempt })
})
route('GET', '/practice/attempts/:id/review', async c => {
  const page = await attempts(c).review(param(c, 'id'), positionCursor(c.req.query('cursor')))
  return page ? c.json(page) : notFound(c)
})
