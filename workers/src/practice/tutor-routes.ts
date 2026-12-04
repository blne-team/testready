import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { findLocale, hasPermission, requestBodyLimits, tutorLimits } from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { conversationReply, hostedTutor, storedTutorReply, tutorRequestLimit } from '../tutor/run'
import { badRequest, identifier, payload, textField, uuid, type App, requestBodyLimit, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { LearningRepository } from '../learning/repository'
import { PracticeRepository } from './repository'
import { PracticeTutorHistory, reviewPracticeTutorReport, practiceTutorReports } from './tutor-history'
import { tutorCatalog } from '../tutor/agent'
import { readTutorFollowUp, type TutorContext } from '../tutor/history'
import { tutorMaterials } from '../tutor/materials'

export const practiceTutorRoutes = new Hono<App>()
const route = hostedRoute(practiceTutorRoutes)
const path = '/practice/attempts/:id/explain'
const operation = 'ai.practice_explain'
const tutorPayloadLimit = requestBodyLimit(requestBodyLimits.tools)
const notFound = (c: RequestContext) => c.json({ error: 'attempt_not_found' }, 404)
const practiceExplanationRequest = 'Explain my answer to this question.'

async function practiceTutorQuestion(c: RequestContext, rawId: unknown, rawQuestionId: unknown) {
  const id = textField(rawId, uuid)
  const questionId = textField(rawQuestionId, identifier)

  const attempts = new PracticeRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  const reviewed = await attempts.reviewedQuestion(id, questionId)
  if (!reviewed) return null
  const { bankSlug, bankVersion, collectionId, ...question } = reviewed
  const learning = new LearningRepository(c)
  const teaching = () => learning.practiceTeaching(collectionId, { slug: bankSlug, version: bankVersion }, questionId)
  const guide = await teaching()
  const scope = [id, questionId, String(guide.guideRevision), guide.id ?? '', String(guide.lessonRevision)]
  const source = { kind: 'practice' as const, attemptId: id, questionId, bankSlug, references: guide.references }
  const searchCatalog = hasPermission(c.get('actor'), 'search.view')
  const history = new PracticeTutorHistory(c, id, questionId, scope)
  const stillAvailable = async () => JSON.stringify(reviewed) === JSON.stringify(await attempts.reviewedQuestion(id, questionId)) &&
    JSON.stringify(guide) === JSON.stringify(await teaching())

  async function accessible(context: TutorContext) {
    if (context.catalog.length > tutorLimits.contextCatalog || context.materials.length > tutorLimits.contextMaterials) return false
    return await tutorMaterials(c, source).stillAccessible(context.materials) &&
      (!context.catalog.length || searchCatalog && await tutorCatalog(c).stillAccessible(context.catalog)) && await stillAvailable()
  }

  /** The tutor run for a learner asking in `locale`, the interface language the reply is written in. */
  const input = (locale: string) => ({
    source, teachingGuide: guide.instructions, locale, searchCatalog, stillAvailable,
    // The first explanation answers this request; follow-ups continue from it.
    opening: practiceExplanationRequest, topic: question.stem, context: question,
    trace: {
      id: history.runId,
      start: (capture: () => object) => history.start(locale, () => ({ ...capture(), questionVersion: { bankSlug, bankVersion, questionId } })),
      finish: (status: number) => history.finish(status),
    },
  })
  return { history, accessible, input }
}

route('GET', path, operation, async c => {
  const question = await practiceTutorQuestion(c, c.req.param('id'), c.req.query('questionId'))
  if (!question) return notFound(c)
  const conversation = await question.history.read(question.accessible)
  const auth = await reauthorize(c, operation)
  return auth.response ?? c.json(conversation)
})

route('POST', path, operation, tutorRequestLimit, async c => {
  const body = await payload(c)
  const language = findLocale(body.locale)
  if (!language) return badRequest()
  const question = await practiceTutorQuestion(c, c.req.param('id'), body.questionId)
  if (!question) return notFound(c)
  const followUp = readTutorFollowUp(body.followUp)
  return hostedTutor(c, {
    ...question.input(language.code), image: body.image,
    async conversation() {
      const history = await question.history.history(followUp)
      if (!history) return null
      return {
        ...history,
        async record({ reply, materials, catalog }) {
          const bounded = { ...reply, explanation: reply.explanation.slice(0, tutorLimits.storedReplyChars) }
          const id = await history.record(storedTutorReply(bounded), materials, catalog)
          return id ? conversationReply(bounded, id) : null
        },
      }
    },
  })
})

route('POST', `${path}/report`, operation, tutorPayloadLimit, async c => {
  const body = await payload(c)
  if (body.share !== true) return badRequest()
  const turnId = textField(body.turnId, uuid)
  const question = await practiceTutorQuestion(c, c.req.param('id'), body.questionId)
  if (!question) return notFound(c)
  if (await question.history.report(turnId, question.accessible)) return c.body(null, 204)
  return (await reauthorize(c, operation)).response ?? c.json({ error: 'not_found' }, 404)
})

route('GET', '/manager/data/tutor-reports', 'owner', async c => {
  const after = c.req.query('after')
  const cursor = after && /^(\d+):([0-9a-f-]+)$/.exec(after)
  if (after && (!cursor || !uuid.test(cursor[2]) || !Number.isSafeInteger(Number(cursor[1])))) return badRequest()
  return c.json(await practiceTutorReports(c, cursor ? { time: Number(cursor[1]), id: cursor[2] } : null))
})

route('GET', '/manager/data/tutor-reports/:id', 'owner', async c => {
  const report = await reviewPracticeTutorReport(c, textField(c.req.param('id'), uuid))
  if (report) return c.json(report)
  return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'not_found' }, 404)
})
