import { Hono } from 'hono'
import { z } from 'zod'
import { answerBodyBytes, itemResponse, lessonId, practiceDrawSizes, practiceModes, type AttemptReviewPage, type LearnerExamPage } from '@testready/shared'
import { digest } from '../platform/digest'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { applyCommand } from './attempts'
import { writtenAnswerJudge } from '../catalog/grading'
import { examCursor, ExamRepository } from './exams'
import { PracticeRepository } from './repository'
import { idField, idParam, keysetCursor, parsed, positionCursor, revisionField } from '../platform/request'

export const practiceRoutes = new Hono<App>()
const route = hostedRoute(practiceRoutes)

const store = (c: RequestContext) => new PracticeRepository(c)

/**
 * Starts an attempt at a practice set's release in a practice mode, from a lecture's checkpoint when `lectureId` names it,
 * or practising the learner's mistakes in a learning. Only a random draw takes `count`; a checkpoint asks its questions in
 * order.
 */
const startBody = z.union([
  z.strictObject({
    slug: idField, version: z.number().int().min(1), lectureId: idField.optional(),
    mode: z.enum(practiceModes).default('sequential'),
    count: z.literal(practiceDrawSizes).optional(),
  }).refine(({ mode, count, lectureId }) => (count === undefined || mode === 'random') && (lectureId === undefined || mode === 'sequential')),
  z.strictObject({ learningId: idField, mode: z.literal('mistakes') }),
])
/** The start's canonical inputs are also the inputs used to create the attempt. */
type PracticeStartIdentity = { mode: 'mistakes'; learningId: string } | {
  mode: z.output<typeof startBody>['mode']; slug: string; version: number; lectureId: string | null; count: number | null
}
function practiceStartOf(body: z.output<typeof startBody>): PracticeStartIdentity {
  if ('learningId' in body) return { mode: body.mode, learningId: body.learningId }
  return { mode: body.mode, slug: body.slug, version: body.version, lectureId: body.lectureId ?? null, count: body.count ?? null }
}
const examStartBody = z.strictObject({ revision: revisionField })
const commandBody = z.strictObject({
  expectedRevision: revisionField,
  mutationId: idField,
  action: z.discriminatedUnion('type', [
    // A practice set's question by its id, or a lesson's question stop by its object's id.
    z.strictObject({ type: z.literal('answer'), questionId: z.union([idField, lessonId]), response: itemResponse }),
    z.strictObject({ type: z.literal('move'), position: z.number().int().min(0) }),
    z.strictObject({ type: z.literal('finish') }),
  ]),
})

route('GET', '/practice/attempts', 'session', async c => c.json(await store(c).list(keysetCursor(c.req.query('cursor')))))

type AttemptStart = PracticeStartIdentity | { mode: 'exam'; examId: string; revision: number }

/** Replays do not spend another start. A concurrent start must match the same normalized inputs too. */
async function startAttempt(c: RequestContext, id: string, start: AttemptStart) {
  const identity = await digest(JSON.stringify(start))
  const attempts = store(c)
  let saved = await attempts.loadWithStart(id)
  if (!saved) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return fail(c, 'rate_limited', 429)
    const started = start.mode === 'exam'
      ? await new ExamRepository(c).start(id, identity, start.examId, start.revision)
      : 'learningId' in start
        ? await attempts.startLearningMistakes(id, identity, start.learningId)
        : await attempts.start(id, identity, start)
    saved = await attempts.loadWithStart(id)
    if (!saved) {
      if (start.mode === 'exam') return (await reauthorize(c, 'practice.write')).response ?? fail(c, 'exam_changed', 409)
      if (!started && start.mode === 'mistakes') {
        const empty = 'learningId' in start ? await attempts.noLearningMistakes(start.learningId) : await attempts.noMistakes(start)
        if (empty) return fail(c, 'no_mistakes', 409)
      }
      return fail(c, 'attempt_not_found', 404)
    }
  }
  return saved.startDigest === identity ? c.json({ attempt: saved.attempt }) : fail(c, 'attempt_conflict', 409)
}

route('PUT', '/practice/attempts/:id', 'practice.write', async c =>
  startAttempt(c, idParam(c, 'id'), practiceStartOf(await parsed(c, startBody))))

/** A page of the exams the learner can take, after the `cursor` query value. */
route('GET', '/exams', 'practice.read', async c => c.json(await new ExamRepository(c).list(examCursor(c.req.query('cursor'))) satisfies LearnerExamPage))

/**
 * Starts attempt `id` at an exam as published at `revision`, the revision the learner read its terms at; replaying the
 * start returns the attempt. `exam_changed` when the exam was withdrawn or republished since, or is out of reach.
 */
route('PUT', '/exams/:examId/attempts/:id', 'practice.write', async c => {
  const examId = idParam(c, 'examId')
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, examStartBody)
  return startAttempt(c, id, { mode: 'exam', examId, revision })
})

route('GET', '/practice/attempts/:id', 'practice.read', async c => {
  const attempt = await store(c).load(idParam(c, 'id'))
  return attempt ? c.json({ attempt }) : fail(c, 'attempt_not_found', 404)
})

/** A page of a finished attempt's review, after the `cursor` query value (a position). */
route('GET', '/practice/attempts/:id/review', 'practice.read', async c => {
  const page = await store(c).review(idParam(c, 'id'), positionCursor(c.req.query('cursor')))
  return page ? c.json(page satisfies AttemptReviewPage) : fail(c, 'attempt_not_found', 404)
})

route('PATCH', '/practice/attempts/:id', 'practice.write', requestBodyLimit(answerBodyBytes), async c => {
  const id = idParam(c, 'id')
  const command = await parsed(c, commandBody)
  const result = await applyCommand(store(c), id, command,
    writtenAnswerJudge(c.env, c.get('actor').id))
  if (!('error' in result)) return c.json({ attempt: result.attempt, appliedRevision: result.appliedRevision })
  // A command that did not apply may have lost access while it was graded; that answers first.
  return (await reauthorize(c, 'practice.write')).response ?? fail(c, result.error, result.status, { attempt: result.attempt })
})
