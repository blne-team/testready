import { Hono } from 'hono'
import { z } from 'zod'
import { practiceAnswerLimit, practiceDrawSizes, practiceModes } from '@testready/shared'
import { CatalogRepository } from '../catalog/repository'
import { QuestionImages } from '../catalog/question-images'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App, RequestContext } from '../platform/http'
import { contentLanguage } from '../platform/site-languages'
import { applyCommand } from './attempts'
import { judgeShortAnswer } from '../catalog/grading'
import { ExamRepository } from './exams'
import { PracticeRepository } from './repository'
import { idField, idParam, keysetCursor, parsed, revisionField, trimmedField } from '../platform/request'

export const practiceRoutes = new Hono<App>()
const route = hostedRoute(practiceRoutes)

route('GET', '/catalog/sets', 'practice.read', async c => c.json({ sets: await new CatalogRepository(c).list() }))
/** A question image, for anyone who may open a published collection whose questions show it. */
route('GET', '/catalog/images/:image', 'session', c => new QuestionImages(c).serveForLearner(idParam(c, 'image')))

const store = (c: RequestContext) => new PracticeRepository(c)

/**
 * Starts an attempt at a practice set's release in a practice mode, from a lecture's checkpoint when `lectureId` names it.
 * Only a random draw takes `count`; a checkpoint asks its questions in order.
 */
const startBody = z.strictObject({
  slug: idField, version: z.number().int().min(1), lectureId: idField.optional(),
  mode: z.enum(practiceModes).default('sequential'),
  count: z.literal(practiceDrawSizes).optional(),
}).refine(({ mode, count, lectureId }) => (count === undefined || mode === 'random') && (lectureId === undefined || mode === 'sequential'))
const examStartBody = z.strictObject({ revision: revisionField })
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

route('PUT', '/practice/attempts/:id', 'practice.write', async c => {
  const id = idParam(c, 'id')
  const { slug, version, lectureId, mode, count } = await parsed(c, startBody)
  const attempts = store(c)
  let attempt = await attempts.load(id)
  if (!attempt) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return c.json({ error: 'rate_limited' }, 429)
    const started = await attempts.start(id, { slug, version }, { lectureId: lectureId ?? null, mode, count: count ?? null })
    attempt = await attempts.load(id)
    if (!started && !attempt && mode === 'mistakes' && await attempts.noMistakes({ slug, version })) return c.json({ error: 'no_mistakes' }, 409)
  }
  if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
  if (attempt.set?.slug !== slug || attempt.set.version !== version || attempt.mode !== mode) return c.json({ error: 'attempt_conflict' }, 409)
  return c.json({ attempt })
})

route('GET', '/exams', 'practice.read', async c => c.json({ exams: await new ExamRepository(c).list() }))

/**
 * Starts attempt `id` at an exam as published at `revision`, the revision the learner read its terms at; replaying the
 * start returns the attempt. `exam_changed` when the exam was withdrawn or republished since, or is out of reach.
 */
route('PUT', '/exams/:examId/attempts/:id', 'practice.write', async c => {
  const examId = idParam(c, 'examId')
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, examStartBody)
  const attempts = store(c)
  let attempt = await attempts.load(id)
  if (!attempt) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return c.json({ error: 'rate_limited' }, 429)
    await new ExamRepository(c).start(id, examId, revision)
    attempt = await attempts.load(id)
    if (!attempt) return (await reauthorize(c, 'practice.write')).response ?? c.json({ error: 'exam_changed' }, 409)
  }
  return attempt.exam?.id === examId ? c.json({ attempt }) : c.json({ error: 'attempt_conflict' }, 409)
})

route('GET', '/practice/attempts/:id', 'practice.read', async c => {
  const attempt = await store(c).load(idParam(c, 'id'), true)
  return attempt ? c.json({ attempt }) : c.json({ error: 'attempt_not_found' }, 404)
})

route('PATCH', '/practice/attempts/:id', 'practice.write', async c => {
  const id = idParam(c, 'id')
  const command = await parsed(c, commandBody)
  const { status, ...result } = await applyCommand(store(c), id, command, async input =>
    judgeShortAnswer(c.env, c.get('actor').id, (await contentLanguage(c.env.DB)).name, input))
  if (status === 200) return c.json(result, status)
  // A command that did not apply may have lost access while it was graded; that answers first.
  return (await reauthorize(c, 'practice.write')).response ?? c.json(result, status)
})
