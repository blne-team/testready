import { Hono } from 'hono'
import { learningLimits, requestBodyLimits, type LectureDraftResult, type PreparedNarration } from '@testready/shared'
import { routeCompletion } from '../ai/learner-model'
import { hostedRoute, type RouteOptions } from '../platform/authorization'
import { requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { contentLanguage } from '../platform/site-languages'
import { idParam as param, notFound, parsed, parseValue, validationMessages } from '../platform/request'
import { draftBody, guidePreviewBody, planBody, deckBody, sectionsQuery } from './authoring-input'
import { LearningAuthoring } from './authoring'
import { AuthoringSources } from './authoring-sources'
import { atRevision, refused } from './authoring-routes'
import { LectureNarration, unprepared } from './lecture-narration'
import { previewGuide } from './guide-preview'
import { LectureImages } from './lecture-images'
import { draftedDeck, draftLecture } from './lecture-drafter'
import { plannedSyllabus, planSyllabus } from './planner'

/** Syllabus planning, lecture decks, guide previews and the section text they draw on. */
export const composingRoutes = new Hono<App>()
const route = hostedRoute(composingRoutes)
const read: RouteOptions = { agent: 'learning:read' }
const author: RouteOptions = { agent: 'learning:author' }
const size = requestBodyLimit(requestBodyLimits.learning)
const canvasSize = requestBodyLimit(requestBodyLimits.canvas)
const sources = (c: RequestContext) => new AuthoringSources(c)

// A staff test of a draft guide, counted in the staff member's daily AI allowance like every use of their model.
route('POST', '/learnings/:id/guide/preview', 'learning.author', size, async c => {
  const id = param(c, 'id')
  const { locale, instructions, question } = await parsed(c, guidePreviewBody)
  const store = sources(c)
  if (!await store.canPreviewGuide(id)) return notFound(c)
  const complete = await routeCompletion(c)
  if ('response' in complete) return complete.response
  const explanation = await previewGuide(complete, locale.name, instructions, question)
  // The answer took a model call: the author may have lost the right to preview meanwhile.
  if (!await store.canPreviewGuide(id)) return notFound(c)
  return c.json({ explanation })
})

// The AI drafts modules and lectures from the collection's materials and question bank, after the learning's modules.
route('POST', '/learnings/:id/plan', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const { instructions, requestId } = await parsed(c, planBody)
  const store = sources(c)
  const planning = await store.planningSources(id)
  if (!planning) return notFound(c)
  const saved = async (gaps: string[]) => {
    const workspace = await new LearningAuthoring(c).workspace(id)
    return workspace ? c.json({ workspace, gaps }) : notFound(c)
  }
  // A retry of a plan that already saved returns the learning and the plan's gaps without asking the model again.
  const earlier = await store.planSaved(id, requestId)
  if (earlier) return saved(earlier)
  const complete = await routeCompletion(c)
  if ('response' in complete) return complete.response
  const request = { ...planning, instructions, language: (await contentLanguage(c.env.DB)).name }
  const plan = await planSyllabus(complete, request)
  const modules = plannedSyllabus(plan, request)
  if (await store.applyPlan(id, requestId, modules, plan.gaps)) return saved(plan.gaps)
  // A concurrent retry saved the plan first.
  const concurrent = await store.planSaved(id, requestId)
  if (concurrent) return saved(concurrent)
  if (!await store.planningSources(id)) return notFound(c)
  return await store.exceedsSyllabus(id, modules.length, modules.reduce((sum, module) => sum + module.lectures.length, 0))
    ? c.json({ error: 'syllabus_limit' }, 409) : c.json({ error: 'learning_sources_changed' }, 409)
})

route('PUT', '/lectures/:id/deck', 'learning.author', author, canvasSize, async c => {
  const id = param(c, 'id')
  const { revision, deck } = await parsed(c, deckBody, { details: true })
  const store = sources(c)
  const lecture = await store.saveDeck(id, revision, deck)
  return lecture ? c.json({ lecture }) : refused(c, () => store.state('lecture', id), atRevision(revision))
})

route('POST', '/lectures/:id/draft', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const { revision, instructions } = await parsed(c, draftBody)
  const store = sources(c)
  const drafting = await store.draftingSources(id)
  if (!drafting) return notFound(c)
  if (drafting.revision !== revision) return c.json({ error: 'management_conflict' }, 409)
  const complete = await routeCompletion(c)
  if ('response' in complete) return complete.response
  const images = new LectureImages(c, id)
  const request = { ...drafting, instructions, language: (await contentLanguage(c.env.DB)).name, illustrations: images.canGenerate }
  const drafted = draftedDeck(await draftLecture(complete, request), request)
  const checked = ({ deck, references, unknown }: ReturnType<typeof drafted.deck>) => !deck.success
    ? { response: c.json({ error: 'invalid_ai_output', issues: validationMessages(deck.error), unknown }, 502) }
    : references.length > learningLimits.references ? { response: c.json({ error: 'invalid_ai_output', unknown }, 502) }
      : { deck: deck.data, references, unknown }
  // The deck is checked with every illustration it shows before any image is requested.
  const shown = new Set(drafted.illustrations.map(illustration => illustration.id))
  const whole = checked(drafted.deck(shown))
  if ('response' in whole) return whole.response
  // The draft cost a model call: an illustration that cannot be made now, because the AI allowance or the image provider
  // refused it, is left out of the deck and reported rather than losing the draft.
  const made = new Set<string>()
  for (const illustration of drafted.illustrations) {
    if (await images.illustrate(illustration.id, illustration.prompt)) made.add(illustration.id)
  }
  const result = made.size === shown.size ? whole : checked(drafted.deck(made))
  if ('response' in result) return result.response
  const lecture = await store.saveDeck(id, revision, result.deck, result.references)
  return lecture ? c.json({ lecture, unknown: result.unknown } satisfies LectureDraftResult) : refused(c, () => store.state('lecture', id), atRevision(revision))
})

/**
 * Prepares the narration of the lecture's draft deck: synthesizes the beats that have no clip yet with the site's speech
 * provider. An author who can read the lecture but may not have its narration synthesized is refused.
 */
route('POST', '/lectures/:id/narration', 'learning.author', author, async c => {
  const id = param(c, 'id')
  const prepared = await new LectureNarration(c, id).prepare('narrate')
  if (typeof prepared === 'object') return c.json(prepared satisfies PreparedNarration)
  if (prepared === 'missing' && await sources(c).learningOf('lecture', id)) return c.json({ error: 'not_allowed' }, 403)
  return unprepared(c, prepared)
})

/** The text of material sections of the learning's collection, named `materialId:revision:sectionId`. */
route('GET', '/learnings/:id/sections', 'learning.author', read, async c => {
  const references = parseValue(sectionsQuery, c.req.queries('section') ?? [])
  const store = sources(c)
  const id = param(c, 'id')
  if (!await store.learningOf('learning', id)) return notFound(c)
  return c.json({ sections: await store.sectionTexts(id, references) })
})
