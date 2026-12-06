import { Hono } from 'hono'
import { z } from 'zod'
import { canLearn, dayMs, practiceTutorConversationDays, practiceTutorTurnLimit } from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { conversationReply, hostedTutor, storedTutorReply, toolsRequestLimit, tutorImageField, tutorRequestLimit } from '../tutor/run'
import type { App, RequestContext } from '../platform/http'
import { idField, localeField, notFound, parsed, parseValue } from '../platform/request'
import { LearningRepository } from '../learning/repository'
import { PracticeRepository, practiceTutorAccess } from './repository'
import { tutorCatalog } from '../tutor/agent'
import { tutorFollowUpField, TutorTurns, type TutorContext } from '../tutor/history'
import { tutorMaterials } from '../tutor/materials'

export const practiceTutorRoutes = new Hono<App>()
const route = hostedRoute(practiceTutorRoutes)
const path = '/practice/attempts/:id/explain'
const operation = 'ai.practice_explain'
const attemptNotFound = (c: RequestContext) => c.json({ error: 'attempt_not_found' }, 404)
const practiceExplanationRequest = 'Explain my answer to this question.'

const explainBody = z.strictObject({
  questionId: idField, locale: localeField, followUp: tutorFollowUpField.optional(), image: tutorImageField.optional(),
})
const reportBody = z.strictObject({ questionId: idField, turnId: idField, share: z.literal(true) })

/** The answered question a Practice Tutor conversation is about, its teaching guide and the conversation's turns. */
async function practiceTutorQuestion(c: RequestContext, questionId: string) {
  const id = parseValue(idField, c.req.param('id'))
  const attempts = new PracticeRepository(c)
  const reviewed = await attempts.reviewedQuestion(id, questionId)
  if (!reviewed) return null
  const { bankSlug, bankVersion, lectureId, ...question } = reviewed
  const learning = new LearningRepository(c)
  const teaching = () => learning.practiceTeaching({ slug: bankSlug, version: bankVersion }, questionId, lectureId)
  const guide = await teaching()
  const scope = [id, questionId, String(guide.guideRevision), guide.id ?? '', String(guide.lectureRevision)]
  const source = { kind: 'practice' as const, attemptId: id, questionId, bankSlug, references: guide.references }
  const searchCatalog = canLearn(c.get('actor'), 'ai.explain')
  const turns = new TutorTurns(c, {
    kind: 'practice', attemptId: id, questionId, access: practiceTutorAccess('?1', '?5', '?6', '?2'),
    ttlMs: practiceTutorConversationDays * dayMs, turnLimit: practiceTutorTurnLimit,
  }, scope, practiceExplanationRequest)
  const stillAvailable = async () => JSON.stringify(reviewed) === JSON.stringify(await attempts.reviewedQuestion(id, questionId)) &&
    JSON.stringify(guide) === JSON.stringify(await teaching())

  async function accessible(context: TutorContext) {
    return await tutorMaterials(c, source).stillAccessible(context.materials) &&
      (!context.catalog.length || searchCatalog && await tutorCatalog(c).stillAccessible(context.catalog)) && await stillAvailable()
  }

  const input = {
    source, teachingGuide: guide.instructions, searchCatalog, stillAvailable,
    // The first explanation answers this request; follow-ups continue from it.
    opening: practiceExplanationRequest, topic: question.stem,
    context: { ...question, ...(guide.slides.length && { lectureDeck: guide.slides }) },
    traceDetail: { questionVersion: { bankSlug, bankVersion, questionId } },
  }
  return { turns, accessible, input }
}

route('GET', path, operation, async c => {
  const question = await practiceTutorQuestion(c, parseValue(idField, c.req.query('questionId')))
  if (!question) return attemptNotFound(c)
  return c.json(await question.turns.read(question.accessible))
})

route('POST', path, operation, tutorRequestLimit, async c => {
  const { questionId, locale, followUp, image } = await parsed(c, explainBody)
  const question = await practiceTutorQuestion(c, questionId)
  if (!question) return attemptNotFound(c)
  return hostedTutor(c, {
    ...question.input, locale, image,
    async conversation(run) {
      const conversation = await question.turns.conversation(run, followUp)
      if (!conversation) return null
      return {
        ...conversation,
        async record({ reply, materials, catalog }) {
          if (!await conversation.record(reply, materials, catalog)) return null
          return conversationReply({ ...reply, explanation: storedTutorReply(reply).explanation }, run.id)
        },
      }
    },
  })
})

route('POST', `${path}/report`, operation, toolsRequestLimit, async c => {
  const { questionId, turnId } = await parsed(c, reportBody)
  const question = await practiceTutorQuestion(c, questionId)
  if (!question) return attemptNotFound(c)
  if (await question.turns.report(turnId, question.accessible)) return c.body(null, 204)
  return (await reauthorize(c, operation)).response ?? notFound(c)
})
