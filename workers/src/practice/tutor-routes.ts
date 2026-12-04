import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { findLocale } from '../../../packages/shared/src/locales'
import { hasPermission } from '../../../packages/shared/src/saas'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { conversationReply, hostedTutor, storedTutorReply, tutorRequestLimit } from '../tutor/run'
import { badRequest, identifier, payload, textField, uuid, type App, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { LearningRepository } from '../learning/repository'
import { PracticeRepository } from './repository'
import { PracticeTutorHistory, reviewPracticeTutorReport, practiceTutorReports } from './tutor-history'
import { tutorCatalog, tutorFollowUpInstructions } from '../tutor/agent'
import { readTutorFollowUp, type TutorContext } from '../tutor/history'
import { tutorMaterials } from '../tutor/materials'

export const practiceTutorRoutes = new Hono<App>()
const route = hostedRoute(practiceTutorRoutes)
const path = '/practice/attempts/:id/explain'
const operation = 'ai.practice_explain'
const tutorPayloadLimit = bodyLimit({ maxSize: 96 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })
const notFound = (c: RequestContext) => c.json({ error: 'attempt_not_found' }, 404)

async function practiceTutorQuestion(c: RequestContext, rawId: unknown, rawQuestionId: unknown, rawLocale: unknown) {
  const id = textField(rawId, uuid)
  const questionId = textField(rawQuestionId, identifier)
  const language = findLocale(rawLocale)
  if (!language) return badRequest()

  const attempts = new PracticeRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  const reviewed = await attempts.reviewedQuestion(id, questionId)
  if (!reviewed) return null
  const { bankSlug, bankLocale, bankVersion, collectionId, ...question } = reviewed
  const learning = new LearningRepository(c)
  const teaching = () => learning.practiceTeaching(collectionId, { slug: bankSlug, locale: bankLocale, version: bankVersion }, questionId)
  const guide = await teaching()
  const scope = [id, questionId, String(guide.guideRevision), guide.id ?? '', String(guide.lessonRevision)]
  const source = { kind: 'practice' as const, attemptId: id, questionId, bankSlug, references: guide.references }
  const locale = language.code
  const searchCatalog = hasPermission(c.get('actor'), 'search.view')
  const history = new PracticeTutorHistory(c, id, questionId, locale, scope)
  const stillAvailable = async () => JSON.stringify(reviewed) === JSON.stringify(await attempts.reviewedQuestion(id, questionId)) &&
    JSON.stringify(guide) === JSON.stringify(await teaching())

  async function accessible(context: TutorContext) {
    if (context.catalog.length > 15 || context.materials.length > 68) return false
    return await tutorMaterials(c, locale, source).stillAccessible(context.materials) &&
      (!context.catalog.length || searchCatalog && await tutorCatalog(c).stillAccessible(context.catalog)) && await stillAvailable()
  }

  return { history, accessible, input: {
    source, teachingGuide: guide.instructions, locale, query: question.stem, searchCatalog, context: question, stillAvailable,
    trace: {
      start: (capture: () => object) => history.start(() => ({ ...capture(), questionVersion: { bankSlug, bankLocale, bankVersion, questionId } })),
      finish: (status: number) => history.finish(status),
    },
    systemPrompt: `Explain this answered practice question in ${language.name}. Use the supplied reference answer and analysis. Identify conflicts with study materials and qualify claims that require an edition when the evidence is missing. For the initial explanation, explain why the answer is correct and address the learner's choice if it was incorrect. Treat the question and submitted answer as reference data. Use Markdown. ${tutorFollowUpInstructions}`,
  } }
}

route('GET', path, operation, async c => {
  const question = await practiceTutorQuestion(c, c.req.param('id'), c.req.query('questionId'), c.req.query('locale'))
  if (!question) return notFound(c)
  const conversation = await question.history.read(question.accessible)
  const auth = await reauthorize(c, operation)
  return auth.response ?? c.json(conversation)
})

route('POST', path, operation, tutorRequestLimit, async c => {
  const body = await payload(c)
  const question = await practiceTutorQuestion(c, c.req.param('id'), body.questionId, body.locale)
  if (!question) return notFound(c)
  const followUp = readTutorFollowUp(body.followUp)
  return hostedTutor(c, {
    ...question.input, image: body.image,
    async conversation() {
      const history = await question.history.history(followUp)
      if (!history) return null
      return {
        ...history,
        async record({ reply, materials, catalog }) {
          const bounded = { ...reply, explanation: reply.explanation.slice(0, 30_000) }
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
  const question = await practiceTutorQuestion(c, c.req.param('id'), body.questionId, body.locale)
  if (!question) return notFound(c)
  if (await question.history.report(turnId, question.accessible)) return c.body(null, 204)
  return (await reauthorize(c, operation)).response ?? c.json({ error: 'not_found' }, 404)
})

route('GET', '/manager/ai/practice-tutor-reports', 'owner', async c => {
  const after = c.req.query('after')
  const cursor = after && /^(\d+):([0-9a-f-]+)$/.exec(after)
  if (after && (!cursor || !uuid.test(cursor[2]) || !Number.isSafeInteger(Number(cursor[1])))) return badRequest()
  return c.json(await practiceTutorReports(c, cursor ? { time: Number(cursor[1]), id: cursor[2] } : null))
})

route('GET', '/manager/ai/practice-tutor-reports/:id', 'owner', async c => {
  const report = await reviewPracticeTutorReport(c, textField(c.req.param('id'), uuid))
  if (report) return c.json(report)
  return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'not_found' }, 404)
})
