import { z } from 'zod'
import {
  agentRequestLimits, collectionLimits, examDefaults, examLimits, kibibyte, learningLimits, lectureImageLimits, lottieMediaType, materialLimits, materialSectionBatch, materialSectionLimits, minuteMs,
  narrationLimits, newId, practiceSetLimits, rasterImageTypes, readAnimation, requestBodyLimits, savedQuestion, storedFileLimits, type Permission, type PublishedPart,
} from '@testready/shared'
import { fromBase64 } from '../../platform/crypto/digest'
import { idField as id, optionalTrimmedField, revisionField, trimmedField } from '../../platform/web/request'
import { rasterImageContentType } from '../../platform/storage/stored-objects'
import { lectureCreateBody, learningCreateBody, lectureImageBody, lessonBody, moduleBody, syllabusBody } from '../../learning/authoring/input'
import type { AgentCalls } from '../app-call'
import { draftPage } from '../lesson-view'
import { corrected, corrections, namingParts } from './page-corrections'
import { acting, tool, wrong, type AgentTool, type ToolRefusal, type ToolRequest } from './tool'

const writes = ['content.write', 'learning.create'] as const satisfies readonly Permission[]
const staff = ['content.write'] as const satisfies readonly Permission[]
const claimed = `Use the id it answers within ${storedFileLimits.claimMs / minuteMs} minutes, or the file is dropped.`
/** The revision a save is made at. Without one the thing is new. */
const revision = revisionField.optional()

const { collectionId: _collection, owned: _owned, revision: _new, ...learningFields } = learningCreateBody.shape
const { moduleId: _module, revision: _first, ...lectureFields } = lectureCreateBody.shape
const { revision: _saved, ...moduleFields } = moduleBody.shape
const { pages: _pages, macros: _macros, ...lessonFields } = lessonBody.shape

const stays = 'For a new one leave out its id and revision: the answer has them. To change one, name both as you read them, and only what changes: the rest stays.'
/** `shape` with every field left to give. */
const given = <Shape extends Record<string, z.ZodType>>(shape: Shape) => Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, field.optional()])) as { [Key in keyof Shape]: z.ZodOptional<Shape[Key]> }
const refuse = async (issue: string) => ({ status: 400, body: wrong(issue).refused })

/** What an agent goes on with, of a record a save answered: the rest it knows, since it wrote it. */
const slim = (record: object) => Object.fromEntries(['id', 'title', 'revision', 'publishedRevision', 'state', 'position', 'moduleId', 'owned', 'questionCount'].flatMap(key => key in record ? [[key, record[key as keyof typeof record]]] : []))

interface Save {
  /** The record's id and the revision it was read at; neither when it is new. */
  it: string | undefined
  at: number | undefined
  /** What a save of it names, whole. */
  details: readonly string[]
  /** What was given of it, and what a new one has where nothing was. */
  about: Record<string, unknown>
  fresh: Record<string, unknown>
  path: string
  /** Where it is read, and what of that answer it is. */
  from?: string
  read: (body: unknown) => object | undefined
  /** The name a save answers it under. */
  key: string
  create: 'POST' | 'PUT'
}
/** Creates a record, or changes what was given of one and leaves the rest as it is at the revision the agent read. */
async function save({ json }: AgentCalls, { it, at, details, about, fresh, path, from = path, read, key, create }: Save) {
  if ((it === undefined) !== (at === undefined)) return refuse('To change one, name both its id and its revision. A new one has neither')
  const fields = Object.fromEntries(Object.entries(about).filter(([, value]) => value !== undefined))
  let body: object = { ...fresh, ...fields, ...create === 'PUT' && { revision: null } }
  if (it) {
    const now = await json({ method: 'GET', path: from })
    if (now.status === 404) return refuse(`There is nothing with the id ${it}. For a new one leave out its id and revision`)
    if (now.status >= 400) return now
    const record = read(now.body) as Record<string, unknown> | undefined
    if (!record) return refuse(`There is nothing with the id ${it}. For a new one leave out its id and revision`)
    body = { ...Object.fromEntries(details.map(name => [name, record[name]])), ...fields, revision: at }
  }
  const { status, body: saved } = await json({ method: it ? 'PUT' : create, path, body })
  return { status, body: status < 400 ? { [key]: slim((saved as Record<string, object>)[key]!) } : saved }
}

/** The upload of a file an agent sent inline, as the editor uploads one: refused past `maxBytes`, its kind's bound. */
const upload = (lectureId: string, media: string, bytes: Uint8Array<ArrayBuffer>, type: string, maxBytes: number): ToolRequest | ToolRefusal => bytes.byteLength > maxBytes
  ? { refused: { error: 'agent_file_too_large', maxBytes } }
  : { method: 'PUT', path: `/authoring/lectures/${lectureId}/media/${media}`, file: { bytes, type }, answer: () => ({ id: media }) }

/** What is published by itself, and where its calls are. The parts of a learning go live together. */
const published = { course: 'collections', material: 'materials', practice_set: 'practice-sets', exam: 'exams' } as const
const parts = { learning: 'authoring/learnings', module: 'authoring/modules', lecture: 'authoring/lectures', guide: 'authoring/learnings' } as const

/** Writing courses and what is in them. Each save is a draft, which only `publish` shows to learners. */
export const prepareTools: AgentTool[] = [
  acting({
    name: 'save_course', needs: staff, changes: 'drafts',
    description: `Creates a course, closed to learners until it is published, or changes one. ${stays}`,
    input: z.strictObject({ courseId: id.optional(), revision, ...given({ title: trimmedField(collectionLimits.title), summary: optionalTrimmedField(collectionLimits.summaryChars).describe('What one learns in it, in a sentence or two'), subjectId: id.nullable().describe('One of the subjects list names, or null') }) }),
    run: ({ courseId, revision: at, ...about }, { calls }) => save(calls, {
      it: courseId, at, details: ['title', 'summary', 'subjectId'], about, fresh: { summary: '', subjectId: null }, path: courseId ? `/collections/${courseId}` : '/collections', read: body => (body as { collection: object }).collection, key: 'collection', create: 'POST',
    }),
  }),
  acting({
    name: 'save_learning', needs: writes, changes: 'drafts',
    description: `Creates a learning, a path of modules and lectures, in a course, or changes its details. ${stays} A new one can be made with its \`modules\` and their lectures at once, which saves many calls. \`own\` true makes it the person's own private one, theirs to study at once; else it is a draft for the course.`,
    input: z.strictObject({
      learningId: id.optional(), revision, courseId: id.optional().describe('The course of a new one'), own: z.boolean().optional(), ...given(learningFields),
      modules: z.array(z.strictObject({ title: moduleFields.title, description: moduleFields.description.default(''), lectures: z.array(z.strictObject({ title: lectureFields.title, objectives: lectureFields.objectives.default(''), references: lectureFields.references.default([]) })).default([]) })).optional().describe('Of a new one, in order'),
    }),
    async run({ learningId, revision: at, courseId, own = false, modules = [], ...about }, { calls }) {
      if (learningId && modules.length) return refuse('Only a new learning takes modules. Add one with save_module')
      if (!learningId && !courseId) return refuse('A new learning names its courseId')
      const it = learningId ?? newId()
      const saved = await save(calls, {
        it: learningId, at, details: ['title', 'description', 'references'], about, fresh: { description: '', references: [], collectionId: courseId, owned: own }, path: `/authoring/learnings/${it}`, key: 'learning', create: 'PUT',
        read: body => (body as { workspace: { learning: object } }).workspace.learning,
      })
      if (saved.status >= 400) return saved
      const made: { module: object; lectures: object[] }[] = []
      /** A part that is refused takes the learning along, so that a second try makes no second one. */
      const undone = async (refused: { status: number; body: unknown }) => {
        const { status } = await calls.json({ method: 'DELETE', path: `/authoring/learnings/${it}` })
        return status < 400 ? refused : { ...refused, body: { ...refused.body as object, learningId: it } }
      }
      for (const { lectures, ...module } of modules) {
        const moduleId = newId()
        const added = await calls.json({ method: 'PUT', path: `/authoring/modules/${moduleId}`, body: { ...module, learningId: it, revision: null } })
        if (added.status >= 400) return undone(added)
        made.push({ module: slim((added.body as { module: object }).module), lectures: [] })
        for (const lecture of lectures) {
          const written = await calls.json({ method: 'PUT', path: `/authoring/lectures/${newId()}`, body: { ...lecture, learningId: it, moduleId, practice: null, revision: null } })
          if (written.status >= 400) return undone(written)
          made.at(-1)!.lectures.push(slim((written.body as { lecture: object }).lecture))
        }
      }
      return modules.length ? { ...saved, body: { ...saved.body as object, modules: made } } : saved
    },
  }),
  acting({
    name: 'save_module', needs: writes, changes: 'drafts',
    description: `Creates a module, last in a learning's syllabus, or changes its title or description. ${stays}`,
    input: z.strictObject({ moduleId: id.optional(), revision, learningId: id, ...given({ title: moduleFields.title, description: moduleFields.description }) }),
    run: ({ moduleId, revision: at, learningId, ...about }, { calls }) => save(calls, {
      it: moduleId, at, details: ['title', 'description'], about: { learningId, ...about }, fresh: { description: '' }, path: `/authoring/modules/${moduleId ?? newId()}`, key: 'module', create: 'PUT', from: `/authoring/learnings/${learningId}`,
      read: body => (body as { workspace: { modules: { id: string }[] } }).workspace.modules.find(module => module.id === moduleId),
    }),
  }),
  acting({
    name: 'save_lecture', needs: writes, changes: 'drafts',
    description: `Creates a lecture, last in a module, or changes its details: title, objectives as observable actions, cited sections and a checkpoint of questions from one practice set. ${stays} Its lesson is written with write_lesson.`,
    input: z.strictObject({ lectureId: id.optional(), revision, moduleId: id.optional().describe('The module of a new one'), learningId: id, ...given({ title: lectureFields.title, objectives: lectureFields.objectives, references: lectureFields.references, practice: lectureFields.practice, announced: lectureFields.announced }) }),
    async run({ lectureId, revision: at, moduleId, learningId, ...about }, { calls }) {
      if (!lectureId && !moduleId) return refuse('A new lecture names its moduleId')
      return save(calls, {
        it: lectureId, at, details: ['title', 'objectives', 'references', 'practice', 'announced'], about: { learningId, ...about }, fresh: { objectives: '', references: [], practice: null, moduleId }, path: `/authoring/lectures/${lectureId ?? newId()}`, key: 'lecture', create: 'PUT',
        read: body => (body as { lecture: object }).lecture,
      })
    },
  }),
  tool({
    name: 'order_syllabus', needs: writes, changes: 'drafts',
    description: 'Orders a learning\'s syllabus: every module in order, each with every lecture that is to sit in it in order, at the revisions open gave. Moves lectures between modules. Leaving one out changes nothing.',
    input: z.strictObject({ learningId: id, ...syllabusBody.shape }),
    request: ({ learningId, modules }) => ({ method: 'PUT', path: `/authoring/learnings/${learningId}/syllabus`, body: { modules } }),
  }),
  tool({
    name: 'write_lesson', needs: writes, changes: 'drafts',
    description: `Writes pages of a lecture's draft lesson. Read the guide first: lesson, format, and the topics your page needs, which have the whole form of a page. One call carries at most ${Math.floor(requestBodyLimits.lesson / kibibyte)} KiB, so write one page or a few at a time, each call with the revision the one before answered. To change part of a page already written, use correct_page. A page whose form is wrong comes back with the path of each problem, and nothing is saved. A save answers the new revision and \`problems\`, what the checks find in those pages: fix them.`,
    input: z.strictObject({
      lectureId: id, ...lessonFields, macros: z.record(z.string(), z.string()).optional().describe('TeX macros for every formula of the lesson'),
      pages: z.array(z.record(z.string(), z.unknown())).describe('The pages this call writes, each {id, regions, objects, steps}: new, or in place of the page of its id'),
    }),
    request: ({ lectureId, ...lesson }) => ({ method: 'PUT', path: `/authoring/lectures/${lectureId}/lesson`, body: lesson }),
  }),
  acting({
    name: 'correct_page', needs: writes, changes: 'drafts',
    description: 'Changes part of one page of a lecture\'s draft lesson and leaves the rest as it is, so you send only what changes. `replace` changes a piece of text inside a part, such as one element of an illustration\'s svg or a sentence of what a step says. `objects`, `steps` and `regions` change fields of parts, or add parts. Answers the new revision and `problems`, as write_lesson does. A correction whose page would be wrong saves nothing, and says what is wrong with which part.',
    input: z.strictObject({
      lectureId: id, revision: revisionField, page: z.int().min(1).describe('The page\'s number in the lesson, from 1'), ...corrections.shape,
    }),
    async run({ lectureId, revision: at, page: number, ...changes }, { calls }) {
      const draft = await draftPage(calls, lectureId, number)
      if (!draft) return { status: 404, body: { error: 'not_found' } }
      const made = corrected(draft.page, changes)
      if ('refused' in made) return refuse(made.refused)
      const { version: _version, ...header } = draft.header
      const saved = await calls.json({ method: 'PUT', path: `/authoring/lectures/${lectureId}/lesson`, body: { ...header, revision: at, pages: [made.page] } })
      return { ...saved, body: namingParts(saved.body, made.page) }
    },
  }),
  tool({
    name: 'add_lesson_media', needs: writes, changes: 'drafts', outside: true,
    description: `Adds a file to a lecture for its lesson to show: one of \`image\` (a ${rasterImageTypes.map(type => type.toUpperCase()).join(', ')} file in base64, at most ${agentRequestLimits.imageBytes} bytes), \`animation\` (a Lottie animation's JSON, at most ${agentRequestLimits.animationBytes} bytes, its images embedded and its fonts naming no file) or \`prompt\` (what to draw, for the organization's image service). ${claimed} Say in the object's alt text what it shows.`,
    input: z.strictObject({ lectureId: id, image: z.base64().optional(), animation: z.record(z.string(), z.unknown()).optional(), prompt: trimmedField(lectureImageLimits.promptChars).optional() }),
    request({ lectureId, image, animation, prompt }, created) {
      if ([image, animation, prompt].filter(given => given !== undefined).length !== 1) return wrong('Send one of image, animation and prompt')
      if (prompt !== undefined) return { method: 'POST', path: `/authoring/lectures/${lectureId}/media`, body: { prompt } satisfies z.input<typeof lectureImageBody> }
      if (animation) {
        return readAnimation(animation) ? upload(lectureId, created, new TextEncoder().encode(JSON.stringify(animation)) as Uint8Array<ArrayBuffer>, lottieMediaType, agentRequestLimits.animationBytes)
          : wrong('A Lottie animation embeds its images as data URIs, and its fonts name no file')
      }
      const bytes = fromBase64(image!)
      const type = rasterImageContentType(bytes)
      return type ? upload(lectureId, created, bytes, type, agentRequestLimits.imageBytes) : wrong(`The image is not a ${rasterImageTypes.join(', ')} file`)
    },
  }),
  tool({
    name: 'prepare_narration', needs: writes, changes: 'drafts',
    description: `Voices a lecture's draft lesson, at most ${narrationLimits.clipsPerRequest} clips a call: call it once the lesson is final, and again until \`remaining\` is 0. Where the organization has a voice, a lecture is published only with every clip.`,
    input: z.strictObject({ lectureId: id }),
    request: ({ lectureId }) => ({ method: 'POST', path: `/authoring/lectures/${lectureId}/narration` }),
  }),
  tool({
    name: 'save_material', needs: ['content.write', 'learning.view'], changes: 'drafts', outside: true,
    description: `Begins saving a study material; its sections follow with write_material_sections, and it changes only when the last is written. In a course, with courseId, it is a draft: a new one, or an existing one at its revision, all of whose sections it replaces. In a learning the person studies, with learningId, it is their own private one, added once and never changed: its title alone counts. Answers materialId and the \`save\` token. \`keepSections\` true changes only the details of a course's material, whose title and edition stay.`,
    input: z.strictObject({
      materialId: id.optional(), revision, courseId: id.optional(), learningId: id.optional(), title: trimmedField(materialLimits.title),
      edition: optionalTrimmedField(materialLimits.edition).default(''), sourceUrl: z.string().max(materialLimits.url).default('').describe('The https address it is published at, or empty'),
      practiceSetIds: z.array(id).default([]).describe('Practice sets of the course it supports'), file: id.nullable().default(null).describe('The id of the original it has, from open, to keep it'), keepSections: z.boolean().optional(),
    }),
    request({ materialId = newId(), revision: at, courseId, learningId, title, ...details }) {
      if (!courseId === !learningId) return wrong('Name either the courseId or the learningId')
      const answer = (save: unknown) => ({ materialId, ...save as object })
      return learningId ? { method: 'PUT', path: `/learnings/${learningId}/materials/${materialId}`, body: { title, file: null }, answer }
        : { method: 'PUT', path: `/materials/${materialId}`, body: { collectionId: courseId, revision: at ?? null, title, ...details }, answer }
    },
  }),
  tool({
    name: 'write_material_sections', needs: ['content.write', 'learning.view'], changes: 'drafts', outside: true,
    description: `Writes the sections of a save that save_material began, in order, at most ${materialSectionLimits.batchSections} sections and ${materialSectionLimits.batchChars} characters of text a call: \`from\` is the number written so far (0, then each answer's \`written\`), and \`last\` true on the final batch completes it. A section has a new UUID as its \`id\`, a \`locator\` saying where it is in the source, such as "Chapter 2, §3" (up to ${materialLimits.locator} characters), its \`text\`, and its \`format\`: \`markdown\`, with tables as Markdown and equations as $…$, or \`plain\`. An unfinished save is dropped after ${storedFileLimits.claimMs / minuteMs} minutes.`,
    input: z.strictObject({ materialId: id, learningId: id.optional().describe('The learning of an own material'), ...materialSectionBatch.shape }),
    request: ({ materialId, learningId, ...batch }) => ({ method: 'PUT', path: `${learningId ? `/learnings/${learningId}/materials` : '/materials'}/${materialId}/sections`, body: batch }),
  }),
  tool({
    name: 'save_practice_set', needs: staff, changes: 'drafts',
    description: `Creates a practice set in a course, or changes its title and questions, at most ${practiceSetLimits.batchQuestions} questions a call. Each of \`questions\` is new, or changes the one whose id it has; the rest stay. One to change keeps its \`position\` and its \`image\` when you leave them out, and loses the picture with \`image\` null. A new one goes last, or to the \`position\` you give. For a new set leave out setId and revision: the answer has them, with the ids of the questions. Read the guide's topic practice first.`,
    input: z.strictObject({
      setId: id.optional(), revision, courseId: id, title: trimmedField(practiceSetLimits.title), examOnly: z.boolean().default(false).describe('Kept for exams, and never practised'),
      questions: z.array(savedQuestion.extend({ id: id.optional() })).default([]), remove: z.array(id).default([]).describe('Ids of questions to take out'),
    }),
    request({ setId, revision: at, courseId, title, examOnly, questions, remove }, created) {
      const written = questions.map(question => ({ ...question, id: question.id ?? newId() }))
      if ((setId === undefined) !== (at === undefined)) return wrong('To change a set, name both its id and its revision. A new one has neither')
      return {
        method: 'PUT', path: `/practice-sets/${setId ?? created}`, body: { collectionId: courseId, title, examOnly, revision: at ?? null, questions: written, moved: [], removed: remove },
        answer: saved => ({ practiceSet: slim((saved as { practiceSet: object }).practiceSet), questionIds: written.map(question => question.id) }),
      }
    },
  }),
  acting({
    name: 'save_exam', needs: staff, changes: 'drafts',
    description: `Creates a timed exam in a course, or changes its terms: minutes, the percent that passes, and how many questions it draws from which of the course's practice sets. ${stays}`,
    input: z.strictObject({
      examId: id.optional(), revision, courseId: id, ...given({
        title: trimmedField(examLimits.title), minutes: z.int().min(1).max(examLimits.minutes), passPercent: z.int().min(1).max(examLimits.passPercent),
        sections: z.array(z.strictObject({ setId: id, count: z.int().min(1).max(examLimits.questions) })).min(1),
      }),
    }),
    run: ({ examId, revision: at, courseId, ...terms }, { calls }) => save(calls, {
      it: examId, at, details: ['title', 'minutes', 'passPercent', 'sections'], about: { collectionId: courseId, ...terms }, fresh: examDefaults, path: `/exams/${examId ?? newId()}`, key: 'exam', create: 'PUT', read: body => (body as { exam: object }).exam,
    }),
  }),
  tool({
    name: 'publish', needs: ['content.publish'], changes: 'shared',
    description: 'Opens drafts to learners, or takes them back: the way to open a course. Do it only when the person asked for it. A course opens as it is. A material, practice set or exam goes live at the `revision` you read; a practice set is never taken back. The parts of a learning go live together or not at all: `parts` names each part, the learning itself (`learning`) among them the first time. To take something back, send `withdraw` true with its kind and id.',
    input: z.strictObject({
      kind: z.enum(['course', 'material', 'practice_set', 'exam', 'learning', 'module', 'lecture', 'guide']), id: id.describe('For a guide, its learning\'s'), revision: revisionField.optional(),
      parts: z.array(z.object({ kind: z.enum(['learning', 'module', 'lecture', 'guide']), id, revision: revisionField })).min(1).max(learningLimits.lectures).optional().describe('What of the learning goes live'), withdraw: z.boolean().optional(),
    }),
    request({ kind, id: it, revision: at, parts: items, withdraw }) {
      const part = kind in parts
      const path = `/${part ? parts[kind as keyof typeof parts] : published[kind as keyof typeof published]}/${it}${kind === 'guide' ? '/guide' : ''}/publication`
      if (withdraw) return kind === 'practice_set' ? wrong('A practice set is not taken back, since attempts ask its questions. Take back its course') : { method: 'DELETE', path }
      if (part) return kind === 'learning' && items ? { method: 'PUT', path, body: { items: items satisfies PublishedPart[] } } : wrong('Send kind learning with its id, and `parts`')
      return kind === 'course' ? { method: 'PUT', path } : at === undefined ? wrong('Name the revision') : { method: 'PUT', path, body: { revision: at } }
    },
  }),
]
