import { z } from 'zod'
import { languageTag, learningLimits, lectureImageLimits, lessonId, lessonMacros, lessonPage, materialReference, readAnimation, withinPlotBudget } from '@testready/shared'
import { idField, optionalTrimmedField, revisionField, trimmedField } from '../platform/request'

/**
 * The bodies of authoring requests, one strict schema per body, shared by the authoring routes and the MCP tools that call
 * them, so an agent's tool schema is the route's contract.
 */

/** A section named in a query as `materialId:revision:sectionId`. */
const namedSection = z.string().transform(value => value.split(':'))
  .pipe(z.tuple([idField, z.string().regex(/^\d{1,15}$/).transform(Number), idField]))
  .transform(([materialId, revision, sectionId]) => ({ materialId, revision, sectionId }))
/** `GET /learnings/:id/sections`: the sections whose text an author reads, each named once. */
export const sectionsQuery = z.array(namedSection).min(1).max(learningLimits.sectionReads)
const references = z.array(materialReference).max(learningLimits.references)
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

const lectureFields = {
  learningId: idField,
  title: trimmedField(learningLimits.title),
  objectives: optionalTrimmedField(learningLimits.objectives).describe('What the learner can do after the lecture, as observable actions'),
  references,
  practice: z.strictObject({
    slug: idField, version: z.number().int().min(1),
    questionIds: z.array(idField).min(1).max(learningLimits.questions).transform(questionIds => [...new Set(questionIds)]),
  }).nullable().describe('A checkpoint: questions of one release of a practice set in the learning\'s collection, or null'),
  announced: z.boolean().optional()
    .describe('Whether a staff learning lists the lecture as coming soon before it is published; omitted means not listed'),
}

/** `PUT /lectures/:id` creating a lecture, appended to module `moduleId`, with no lesson yet. */
export const lectureCreateBody = z.strictObject({ ...lectureFields, moduleId: idField, revision: z.null() })
/**
 * `PUT /lectures/:id` saving a lecture's details at the revision the author read; it stays in its module and place (see
 * `syllabusBody`) and keeps its lesson.
 */
export const lectureSaveBody = z.strictObject({ ...lectureFields, revision: revisionField })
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

/** `PUT /learnings/:id/guide`: the tutor guide, created when `revision` is null. */
export const guideBody = z.strictObject({ instructions: trimmedField(learningLimits.guide), revision: revisionField.nullable() })

const distinct = (ids: string[]) => new Set(ids).size === ids.length

/**
 * `PUT /lectures/:id/lesson`: a save of the draft lesson at the revision the author read: its language and macros, the
 * ids of every page it is to hold in order (`order`), and the pages it writes now (`pages`, each named in `order`), new or
 * replacing the page of their id; a page `order` leaves out goes. A lesson larger than one request's body saves in several,
 * each keeping the pages saved before it (`requestBodyLimits.lesson`).
 */
export const lessonBody = z.strictObject({
  revision: revisionField,
  lang: languageTag.describe('The lesson\'s content language'),
  macros: lessonMacros.optional().describe('TeX macros for every formula of the lesson'),
  order: z.array(lessonId).min(1).refine(distinct, 'Each page is listed once')
    .describe('The id of every page the lesson holds after this save, in order; a page left out is deleted'),
  pages: z.array(lessonPage).refine(pages => distinct(pages.map(page => page.id)), 'Each page is written once')
    .describe('The pages this save writes, new or replacing the page of the same id; every page saved before and still in order is kept'),
}).refine(({ order, pages }) => pages.every(page => order.includes(page.id)), { path: ['order'], message: 'The order names every page written' })
/** `PUT …/lectures/:id/lesson` as the route reads it: `lessonBody`, once its pages' plot expressions fit one save. */
export const lessonSaveBody = withinPlotBudget(({ pages }) => Array.isArray(pages)
  ? (pages as ({ objects?: unknown } | null)[]).flatMap(page => Array.isArray(page?.objects) ? page.objects as unknown[] : []) : [], lessonBody)
/** `POST /lectures/:id/media`, which generates an image of the lecture: what to draw. Its alt text belongs to the image object that shows it. */
export const lectureImageBody = z.strictObject({ prompt: trimmedField(lectureImageLimits.promptChars) })
/**
 * `upload_lesson_image`'s input: an image an agent has, sent inline in base64 as MCP has no binary transport, which the
 * tool uploads to the lecture as the editor uploads one (`PUT /lectures/:id/media/:media`).
 */
export const inlineLessonImage = z.object({ lectureId: idField, image: z.base64().describe('The image file\'s bytes in standard base64') })
/**
 * `upload_lesson_animation`'s input: a Lottie animation an agent has, its JSON as an object, which the tool uploads the same
 * way. The tool checks it whole (`readAnimation`), as it holds it parsed already; the upload route checks only the file's
 * type and first bytes, as the editor's upload streams to R2 and the browser checks an animation before storing it and
 * before playing it.
 */
export const inlineLessonAnimation = z.object({
  lectureId: idField,
  animation: z.record(z.string(), z.unknown()).refine(value => !!readAnimation(value),
    'A Lottie animation (Bodymovin JSON) whose images are embedded as data URIs and whose fonts name no file')
    .describe('The Lottie animation: its JSON, as an object'),
})
