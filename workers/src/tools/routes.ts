import { Hono } from 'hono'
import { z } from 'zod'
import { studyPassagePage } from '../tutor/passage-page'
import { Difficulty, draftQuestionTypes, learningToolLimits, newId, searchLimits, speechLimits, type Question } from '@testready/shared'
import { generateQuestions } from '../catalog/generation'
import { requestBodyLimit, type App } from '../platform/http'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { findQuestions } from '../catalog/search'
import { routeCompletion } from '../ai/learner-model'
import { speakText } from '../tutor/speech'
import { conversationReply, hostedTutor, toolsRequestLimit, tutorRequestLimit } from '../tutor/run'
import { searchTurns, tutorFollowUpField } from '../tutor/history'
import { contentLanguage } from '../platform/site-languages'
import { citedMaterial } from './citations'
import { idParam, localeField, notFound, numberParam, optionalTrimmedField, parsed, parseValue, trimmedField } from '../platform/request'

/** UTF-8 text of the longest speech request, plus JSON framing. */
const speechRequestLimit = requestBodyLimit(speechLimits.textChars * 4 + 1024)

export const learningToolRoutes = new Hono<App>()
const route = hostedRoute(learningToolRoutes)

/** How many questions of each type to generate from a source document; together at most `learningToolLimits.questions`. */
const generateBody = z.strictObject({
  source: trimmedField(learningToolLimits.sourceChars),
  sourceName: optionalTrimmedField(learningToolLimits.sourceNameChars),
  typeCounts: z.partialRecord(z.enum(draftQuestionTypes), z.number().int().min(1))
    .refine(counts => {
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
      return total > 0 && total <= learningToolLimits.questions
    }),
  difficulty: z.enum([Difficulty.Easy, Difficulty.Medium, Difficulty.Hard]),
})

const explainBody = z.strictObject({
  query: trimmedField(learningToolLimits.queryChars), locale: localeField, followUp: tutorFollowUpField.optional(), image: z.string().optional(),
})

route('GET', '/search', 'catalog.search', async c => {
  const query = parseValue(trimmedField(learningToolLimits.queryChars), c.req.query('q'))
  if (!(await c.env.SEARCH_LIMIT.limit({ key: c.get('actor').id })).success) return c.json({ error: 'rate_limited' }, 429)
  return c.json({ matches: await findQuestions(c, query, searchLimits.catalogMatches, 'catalog.search') })
})

route('GET', '/materials/:id/:revision/:position', 'session', async c => {
  const id = idParam(c, 'id')
  const revision = numberParam(c.req.param('revision'), 0)
  const position = numberParam(c.req.param('position'), 0)
  const source = await citedMaterial(c, id, revision, position)
  if (!source) return notFound(c)
  return c.html(studyPassagePage(source, (await contentLanguage(c.env.DB)).code))
})

route('POST', '/speech', 'ai.speech', speechRequestLimit, c => speakText(c))

/** Generates practice questions from a document with the learner's model; the tokens count toward the daily allowance. */
route('POST', '/generate', 'ai.generate', toolsRequestLimit, async c => {
  const { source, sourceName, typeCounts, difficulty } = await parsed(c, generateBody)
  const model = await routeCompletion(c)
  if ('response' in model) return model.response
  const generated = await generateQuestions(model, {
    source, sourceName, typeCounts, difficulty, language: (await contentLanguage(c.env.DB)).name,
  })
  const authorization = await reauthorize(c, 'ai.generate')
  if (!authorization.account) return authorization.response
  const remaining = new Map(Object.entries(typeCounts))
  const count = [...remaining.values()].reduce((total, amount) => total + amount, 0)
  const stems = new Set<string>()
  const questions: Question[] = []
  for (const draft of generated) {
    const permitted = remaining.get(draft.type) ?? 0
    if (stems.has(draft.stem.toLowerCase()) || permitted === 0) continue
    remaining.set(draft.type, permitted - 1)
    stems.add(draft.stem.toLowerCase())
    questions.push({ id: newId(), ...draft })
    if (questions.length === count) break
  }
  return questions.length ? c.json({ questions }) : c.json({ error: 'invalid_ai_output' }, 502)
})

route('POST', '/explain', 'ai.explain', tutorRequestLimit, async c => {
  const { query, locale, followUp, image } = await parsed(c, explainBody)
  const turns = searchTurns(c, query)
  return hostedTutor(c, {
    source: { kind: 'search' }, locale, opening: query, topic: query, image, searchCatalog: true,
    async conversation(run) {
      const conversation = await turns.conversation(run, followUp)
      if (!conversation) return null
      return {
        ...conversation,
        async record({ reply, materials, catalog, matches }) {
          return await conversation.record(reply, materials, catalog) ? conversationReply(reply, run.id, matches) : null
        },
      }
    },
  })
})
