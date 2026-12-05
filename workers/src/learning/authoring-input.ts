import { z } from 'zod'
import { learningLimits, learningPlanLimits, learningToolLimits, lectureDraftLimits } from '@testready/shared'
import { idField, localeField, optionalTrimmedField, revisionField, trimmedField } from '../platform/request'
import { canvasItemsInput, documentPage, documentRef, questionRef } from '../tutor/canvas'
import { lectureRecordingInput } from './lecture-recording'

/**
 * The bodies of authoring requests, one strict schema per body, shared by the authoring routes and the MCP tools that call
 * them, so an agent's tool schema is the route's contract.
 */

export const materialReferenceInput = z.strictObject({ materialId: idField, revision: revisionField, sectionId: idField })
const references = z.array(materialReferenceInput).max(learningLimits.references)
  .refine(refs => new Set(refs.map(ref => ref.materialId + ':' + ref.sectionId)).size === refs.length, 'Each section is cited once')

const learningFields = {
  title: trimmedField(learningLimits.title),
  description: optionalTrimmedField(learningLimits.description),
  references: references.describe('Sections the whole learning draws on'),
}

/** `PUT /learnings/:id` creating a learning (`revision` null) in a collection, as staff's (`owned` false) or the author's own. */
export const learningCreateBody = z.strictObject({ ...learningFields, collectionId: idField, owned: z.boolean(), revision: z.null() })
/** `PUT /learnings/:id` saving a learning's details at the revision the author read. */
const learningSaveBody = z.strictObject({ ...learningFields, revision: revisionField })
export const learningBody = z.union([learningCreateBody, learningSaveBody])

/** `PUT /modules/:id`: a new module (`revision` null), appended to the learning's syllabus, or a module's details. */
export const moduleBody = z.strictObject({
  learningId: idField,
  title: trimmedField(learningLimits.title),
  description: optionalTrimmedField(learningLimits.description),
  revision: revisionField.nullable(),
})

/** A link a lecture lists for further reading; only HTTPS pages, kept in their normalized form. */
const lectureLink = z.strictObject({
  title: trimmedField(learningLimits.title),
  url: z.string().trim().max(learningLimits.url).pipe(z.url({ protocol: /^https$/ })).transform(url => new URL(url).href),
})

const lectureFields = {
  learningId: idField,
  title: trimmedField(learningLimits.title),
  objectives: optionalTrimmedField(learningLimits.objectives).describe('What the learner can do after the lecture, as observable actions'),
  references,
  links: z.array(lectureLink).max(learningLimits.links),
  practice: z.strictObject({
    slug: idField, version: z.number().int().min(1),
    questionIds: z.array(idField).min(1).max(learningLimits.questions).transform(questionIds => [...new Set(questionIds)]),
  }).nullable().describe('A checkpoint: questions of one release of a practice set in the learning\'s collection, or null'),
}

/** `PUT /lectures/:id` creating a lecture, appended to module `moduleId`, with no recording: one comes only from an upload. */
export const lectureCreateBody = z.strictObject({ ...lectureFields, moduleId: idField, revision: z.null() })
/**
 * `PUT /lectures/:id` saving a lecture's details at the revision the author read; it stays in its module and place (see
 * `syllabusBody`). With `media`, the edited transcript of the lecture's own recording.
 */
export const lectureSaveBody = z.strictObject({ ...lectureFields, media: lectureRecordingInput.optional(), revision: revisionField })
export const lectureBody = z.union([lectureCreateBody, lectureSaveBody])

/** `PUT /learnings/:id/syllabus`: every module and lecture of the learning, in order, at the revisions the author read. */
export const syllabusBody = z.strictObject({
  modules: z.array(z.strictObject({
    id: idField, revision: revisionField,
    lectures: z.array(z.strictObject({ id: idField, revision: revisionField })).max(learningLimits.lectures),
  })).max(learningLimits.modules),
}).refine(({ modules }) => {
  const ids = modules.flatMap(module => [module.id, ...module.lectures.map(lecture => lecture.id)])
  return new Set(ids).size === ids.length
}, 'Each module and lecture is listed once')

/** `PATCH` of a staff learning's part: publishing or withdrawing it at the revision the author read. */
export const publicationBody = z.strictObject({ revision: revisionField, action: z.enum(['publish', 'withdraw']) })

/** `PUT /lectures/:id/canvas`: the whole lecture canvas at the revision the author read. */
export const lectureCanvasBody = z.strictObject({ revision: revisionField, items: canvasItemsInput.author })

/** `PUT /learnings/:id/guide`: the tutor guide, created when `revision` is null. */
export const guideBody = z.strictObject({ instructions: trimmedField(learningLimits.guide), revision: revisionField.nullable() })

/** `POST /learnings/:id/guide/preview`: a question to try a draft guide with, answered in `locale`. */
export const guidePreviewBody = z.strictObject({
  locale: localeField, instructions: trimmedField(learningLimits.guide), question: trimmedField(learningToolLimits.queryChars),
})

/** `POST /learnings/:id/plan`; `requestId`, a new id that a retry reuses, saves the plan at most once. */
export const planBody = z.strictObject({ instructions: optionalTrimmedField(learningPlanLimits.instructionsChars), requestId: idField })

/** `POST /lectures/:id/draft`, replacing the canvas at the revision the author read. */
export const draftBody = z.strictObject({ revision: revisionField, instructions: optionalTrimmedField(lectureDraftLimits.instructionsChars) })

/** A diagram of labelled boxes joined by labelled arrows, as authors and the drafter describe it. */
const nodeId = z.string().max(lectureDraftLimits.diagramNodeIdChars)
const stepDiagram = z.object({
  nodes: z.array(z.object({ id: nodeId, label: z.string().trim().min(1).max(lectureDraftLimits.diagramLabelChars) })).max(lectureDraftLimits.diagramNodes),
  edges: z.array(z.object({ from: nodeId, to: nodeId, label: z.string().trim().max(lectureDraftLimits.diagramLabelChars) }))
    .max(lectureDraftLimits.diagramEdges),
})
export type StepDiagram = z.infer<typeof stepDiagram>

/** A step's teaching content, shared by the drafter's output and the steps an author or agent writes. */
export const stepContent = {
  title: z.string().trim().min(1).max(learningLimits.title),
  narration: z.string().trim().min(1).max(lectureDraftLimits.narrationChars),
  explanation: z.string().trim().min(1).max(lectureDraftLimits.explanationChars),
  keyPoints: z.array(z.string().trim().min(1).max(lectureDraftLimits.keyPointChars)).max(lectureDraftLimits.keyPoints),
  example: z.string().trim().max(lectureDraftLimits.exampleChars),
  diagram: stepDiagram,
}

/**
 * Steps an author or agent writes directly: each cites material sections, may ask one question of the collection's
 * question bank, and may play the lecture recording from a moment.
 */
const writtenSteps = z.array(z.strictObject({
  ...stepContent,
  sources: z.array(materialReferenceInput).max(learningLimits.references),
  question: questionRef.nullish(),
  clipAtMs: z.number().int().min(0).nullish(),
  slide: documentRef.extend({ page: documentPage }).nullish()
    .describe('A page of a slide deck among the sections the lecture may cite, to show in a slides player in this step'),
})).min(1).max(lectureDraftLimits.steps)
export type WrittenStep = z.infer<typeof writtenSteps>[number]

/** `PUT /lectures/:id/steps`: the steps that replace the lecture canvas at the revision the author read. */
export const stepsBody = z.strictObject({ revision: revisionField, steps: writtenSteps })
