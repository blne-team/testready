import { Hono } from 'hono'
import { learningLimits, requestBodyLimits, type LectureDraftResult } from '@testready/shared'
import { routeCompletion } from '../ai/learner-model'
import { hostedRoute, type RouteOptions } from '../platform/authorization'
import { badRequest, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { contentLanguage } from '../platform/site-languages'
import { idField, idParam as param, notFound, numberParam, parsed, parseValue } from '../platform/request'
import { draftBody, guidePreviewBody, planBody, stepsBody } from './authoring-input'
import { LearningAuthoring } from './authoring'
import { AuthoringSources } from './authoring-sources'
import { refused } from './authoring-routes'
import { previewGuide } from './guide-preview'
import { composeLecture, resolveWrittenSteps } from './lecture-composer'
import { draftedLecture, draftLecture } from './lecture-drafter'
import { plannedSyllabus, planSyllabus } from './planner'

/**
 * What the AI and an author's written steps compose: a syllabus plan, a drafted lecture, steps laid out on a lecture
 * canvas, a guide preview, and the section text they are grounded in. Each AI use counts in the author's daily allowance.
 * Mounted beside `authoringRoutes`.
 */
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

/**
 * The AI writes one lecture as presented steps (narration, explanation, diagram, key points, worked example, a recording
 * clip and a quiz) from its cited sections and the collection's question bank, keeping its outline, and replaces the
 * lecture canvas at the revision the author saw.
 */
route('POST', '/lectures/:id/draft', 'learning.author', author, size, async c => {
  const id = param(c, 'id')
  const { revision, instructions } = await parsed(c, draftBody)
  const store = sources(c)
  const drafting = await store.draftingSources(id)
  if (!drafting) return notFound(c)
  // A model call is spent only on the lecture the author saw.
  if (drafting.revision !== revision) return c.json({ error: 'management_conflict' }, 409)
  const complete = await routeCompletion(c)
  if ('response' in complete) return complete.response
  const request = {
    learning: drafting.learning, lecture: drafting.lecture, instructions, language: (await contentLanguage(c.env.DB)).name,
    sections: drafting.sections, questions: drafting.questions,
  }
  const { items, references, unknown } = draftedLecture(await draftLecture(complete, request), request, drafting.references)
  const lecture = await store.applyLectureDraft(id, revision, items, references, 'plan')
  // Labels the model invented are dropped from the lecture and named to the author, who may want to review those steps.
  return lecture ? c.json({ lecture, unknown } satisfies LectureDraftResult) : refused(c, () => store.lecture(id), revision)
})

/**
 * Writes a lecture as steps an author or agent composed: each with its narration, explanation, cited sections, diagram,
 * key points, worked example, an optional recording moment, slide and quiz question. The Worker lays them out on the
 * lecture canvas with the drafter's layout and replaces the canvas at the revision the author saw; sections, questions,
 * moments and slides the lecture may not use are left out and named in `unknown`.
 */
route('PUT', '/lectures/:id/steps', 'learning.author', author, canvasSize, async c => {
  const id = param(c, 'id')
  const { revision, steps } = await parsed(c, stepsBody)
  const store = sources(c)
  const named = steps.flatMap(step => [...step.sources, ...step.slide ? [step.slide] : []])
  const writing = await store.writingSources(id, named, steps.flatMap(step => step.question ? [step.question] : []))
  if (!writing) return notFound(c)
  const { steps: resolved, unknown } = resolveWrittenSteps(steps, writing.lecture, writing.sections, writing.questions)
  const { items, references } = composeLecture(writing.lecture, resolved, writing.references)
  const saved = await store.applyLectureDraft(id, revision, items, references, 'edit')
  return saved ? c.json({ lecture: saved, unknown } satisfies LectureDraftResult) : refused(c, () => store.lecture(id), revision)
})

/** The text of material sections of the learning's collection, named `materialId:revision:sectionId`. */
route('GET', '/learnings/:id/sections', 'learning.author', read, async c => {
  const named = c.req.queries('section') ?? []
  if (!named.length || named.length > learningLimits.references) return badRequest()
  const references = named.map(value => {
    const [materialId, revision, sectionId] = value.split(':')
    return { materialId: parseValue(idField, materialId), revision: numberParam(revision, 0), sectionId: parseValue(idField, sectionId) }
  })
  const store = sources(c)
  const id = param(c, 'id')
  if (!await store.learningOf('learning', id)) return notFound(c)
  return c.json({ sections: await store.sectionTexts(id, references) })
})
