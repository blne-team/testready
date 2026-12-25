import { Hono } from 'hono'
import { z } from 'zod'
import { difficulties, itemFormats, learningToolLimits, materialLimits, newId, requestBodyLimits, searchLimits, type Question } from '@testready/shared'
import { generateQuestions } from '../catalog/generation'
import { fail, requestBodyLimit, type App } from '../platform/http'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { findQuestions } from '../catalog/search'
import { routeCompletion } from '../ai/learner-model'
import { speakText } from '../tutor/speech'
import { toolsRequestLimit } from '../tutor/run'
import { contentLanguage } from '../platform/languages'
import { citationSourceBody, citedSection } from './citations'
import { notFound, optionalTrimmedField, parsed, parseValue, trimmedField } from '../platform/request'

const speechRequestLimit = requestBodyLimit(requestBodyLimits.speech)

export const learningToolRoutes = new Hono<App>()
const route = hostedRoute(learningToolRoutes)

/** How many questions of each form to generate from a source document; together at most `learningToolLimits.questions`. */
const generateBody = z.strictObject({
  source: trimmedField(learningToolLimits.sourceChars),
  sourceName: optionalTrimmedField(materialLimits.fileName),
  typeCounts: z.partialRecord(z.enum(itemFormats), z.number().int().min(1))
    .refine(counts => {
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
      return total > 0 && total <= learningToolLimits.questions
    }),
  difficulty: z.enum(difficulties),
})

route('GET', '/search', 'catalog.search', async c => {
  const query = parseValue(trimmedField(learningToolLimits.queryChars), c.req.query('q'))
  if (!(await c.env.SEARCH_LIMIT.limit({ key: c.get('actor').id })).success) return fail(c, 'rate_limited', 429)
  return c.json({ matches: await findQuestions(c, query, searchLimits.catalogMatches, 'catalog.search') })
})

/** A section a tutor reply cited (`CitationSource`), when the learner may still read it where it was cited. */
route('POST', '/citations', 'session', async c => {
  const section = await citedSection(c, await parsed(c, citationSourceBody))
  return section ? c.json({ section }) : notFound(c)
})

route('POST', '/speech', 'ai.speech', speechRequestLimit, c => speakText(c))

/** Generates practice questions from a document with the learner's model; the tokens count toward the daily allowance. */
route('POST', '/generate', 'ai.generate', toolsRequestLimit, async c => {
  const { source, sourceName, typeCounts, difficulty } = await parsed(c, generateBody)
  const model = await routeCompletion(c)
  if ('response' in model) return model.response
  const generated = await generateQuestions(model, {
    source, sourceName, typeCounts, difficulty, language: (await contentLanguage(c.get('scope'))).name,
  })
  const authorization = await reauthorize(c, 'ai.generate')
  if (!authorization.account) return authorization.response
  const remaining = new Map(Object.entries(typeCounts))
  const count = [...remaining.values()].reduce((total, amount) => total + amount, 0)
  const prompts = new Set<string>()
  const questions: Question[] = []
  for (const { format, item } of generated) {
    const permitted = remaining.get(format) ?? 0
    if (prompts.has(item.prompt.toLowerCase()) || permitted === 0) continue
    remaining.set(format, permitted - 1)
    prompts.add(item.prompt.toLowerCase())
    questions.push({ id: newId(), item })
    if (questions.length === count) break
  }
  return questions.length ? c.json({ questions }) : fail(c, 'invalid_ai_output', 502)
})
