import { z } from 'zod'
import { refusedAs } from './errors.ts'
import { packBatches } from './batches.ts'
import { practiceSetLimits } from './limits.ts'
import { item, type Item } from './item.ts'
import type { Question } from './question.ts'
import { questionImageLimits } from './practice.ts'
import { uuidPattern } from './ids.ts'

/**
 * A practice set's draft in the manager workspace, and the revision learners practise when it is published. The draft's
 * questions are rows, which `GET /manager/practice-sets/:id` reads a page at a time (`PracticeSetPage`).
 */
export interface PracticeSetSummary {
  id: string
  collectionId: string
  title: string
  /**
   * The set is for exams only: once published so, only its collection's exams ask its questions, and Practice, Search,
   * the tutor and lecture checkpoints leave it out.
   */
  examOnly: boolean
  revision: number
  publishedRevision: number | null
  questionCount: number
}
/** A page of a collection's practice sets, by title. */
export interface PracticeSetsPage { practiceSets: PracticeSetSummary[]; nextCursor: string | null }
/** A page of a practice set's draft: the draft and its questions after the page whose `nextCursor` it was asked with. */
export interface PracticeSetPage {
  practiceSet: PracticeSetSummary
  questions: Question[]
  nextCursor: string | null
}
/** A practice set as the browser edits it, every question in order: `revision` is null for a new draft. */
export interface PracticeSetForm extends Omit<PracticeSetSummary, 'revision' | 'questionCount'> {
  revision: number | null
  questions: Question[]
}

/**
 * The common forms of a question, which Generate asks for and the practice-set editor starts a question from: each is an
 * item interaction, and true or false is a choice of two options.
 */
export const itemFormats = ['single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer'] as const
export type ItemFormat = typeof itemFormats[number]

/** Whether `item` has the form `format` names. */
export function hasFormat(format: ItemFormat, { interaction }: Item) {
  switch (format) {
    case 'single_choice': return interaction.kind === 'choice' && !interaction.multiple
    case 'multi_choice': return interaction.kind === 'choice' && interaction.multiple
    case 'true_false': return interaction.kind === 'choice' && !interaction.multiple && interaction.options.length === 2
    case 'fill_blank': return interaction.kind === 'textEntry'
    case 'short_answer': return interaction.kind === 'extendedText'
  }
}

export const difficulties = ['easy', 'medium', 'hard'] as const
export type Difficulty = typeof difficulties[number]

/** A request to generate draft questions: the source text to write them from, how many of each form, and how hard. */
export interface DraftGenerationInput {
  source: string
  sourceName: string
  typeCounts: Partial<Record<ItemFormat, number>>
  difficulty: Difficulty
}

/** What Generate asks for until the person changes it: four single-choice questions of medium difficulty. */
export const defaultDraftGeneration = {
  typeCounts: { single_choice: 4 }, difficulty: 'medium',
} as const satisfies Pick<DraftGenerationInput, 'typeCounts' | 'difficulty'>

const imageDescription = z.string().trim().max(questionImageLimits.descriptionChars)

/** A stored question image: its id and the text description that screen readers and the tutor use in its place. */
const questionImageSchema = z.strictObject({ id: z.string().regex(uuidPattern), description: imageDescription })

const questionId = z.string().regex(uuidPattern)
/** A practice-set question as staff save it: its id, its item, and an optional image uploaded to the collection first. */
export const questionSchema = z.strictObject({ id: questionId, item, image: questionImageSchema.optional() })
const position = z.number().int().min(0)

/**
 * One request of a practice set's save (`PUT /manager/practice-sets/:id`), at most `practiceSetLimits.batchBytes` of JSON
 * and `practiceSetLimits.batchQuestions` questions:
 * the title, whether the set is for exams only, and changes to the draft's question rows, each at its position in the set: `questions` added or changed,
 * `moved` to another position, `removed`. `revision` is null for the request that creates the draft, else the revision the
 * request before it answered, so a save of several requests applies them in order. Each change is to its own question.
 */
export const practiceSetBatch = z.strictObject({
  collectionId: z.string().regex(uuidPattern),
  title: z.string().trim().min(1).max(practiceSetLimits.title),
  examOnly: z.boolean(),
  revision: z.number().int().min(0).nullable(),
  questions: z.array(questionSchema.extend({ position }))
    .refine(questions => questions.length <= practiceSetLimits.batchQuestions, refusedAs('practice_set_batch_too_large')),
  moved: z.array(z.strictObject({ id: questionId, position })),
  removed: z.array(questionId),
}).refine(({ questions, moved, removed }) => {
  const ids = [...questions.map(({ id }) => id), ...moved.map(({ id }) => id), ...removed]
  return new Set(ids).size === ids.length
})
export type PracticeSetBatch = z.output<typeof practiceSetBatch>

/** The changes of a practice set's save, before they are split into requests. */
export type PracticeSetChanges = Pick<PracticeSetBatch, 'questions' | 'moved' | 'removed'>
/** One request of a save without its revision, which the request before it answers. */
export type PracticeSetRequest = Omit<PracticeSetBatch, 'revision'>

/** One change of a save, under the request field that carries it. */
type PracticeSetChange = { [K in keyof PracticeSetChanges]: { key: K; change: PracticeSetChanges[K][number] } }[keyof PracticeSetChanges]

/**
 * Splits a save's changes into requests of at most `practiceSetLimits.batchBytes` and `batchQuestions` changes each, in
 * order (removals, moves, then questions), each with the draft's title and whether it is for exams only: at least one
 * request, so a change of those alone is saved, and a change larger than a request alone in its own, which the Worker
 * refuses as `practice_set_batch_too_large`. Callers pass the form they edit; only its collection, title and `examOnly` go
 * into a request, as the Worker's batch is strict.
 */
export function practiceSetRequests({ collectionId, title, examOnly }: Pick<PracticeSetBatch, 'collectionId' | 'title' | 'examOnly'>,
  { questions, moved, removed }: PracticeSetChanges) {
  const fresh = (): PracticeSetRequest => ({ collectionId, title, examOnly, questions: [], moved: [], removed: [] })
  const changes: PracticeSetChange[] = [
    ...removed.map(change => ({ key: 'removed' as const, change })),
    ...moved.map(change => ({ key: 'moved' as const, change })),
    ...questions.map(change => ({ key: 'questions' as const, change })),
  ]
  const batches = packBatches(changes, {
    envelopeBytes: new TextEncoder().encode(JSON.stringify({ ...fresh(), revision: Number.MAX_SAFE_INTEGER })).length,
    maxBytes: practiceSetLimits.batchBytes, maxEntries: practiceSetLimits.batchQuestions,
    entryBytes: ({ change }) => new TextEncoder().encode(JSON.stringify(change)).length + 1,
  })
  return (batches.length ? batches : [[]]).map(batch => {
    const request = fresh()
    for (const { key, change } of batch) (request[key] as PracticeSetChange['change'][]).push(change)
    return request
  })
}

/**
 * A padded base64 `data:` URL of an image of any format the browser reads, SVG drawings among them; the importer stores
 * it as every stored image is prepared.
 */
const imageDataUrl = z.string().regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+={0,2}$/i)
  .refine(data => (data.length - data.indexOf(',') - 1) % 4 === 0)

/**
 * A practice set file staff import: a title, whether the set is for exams only (it is not unless the file says so), and
 * its questions, each an item with an optional image as a base64 data URL. The importer stores each image before it saves
 * the set, which the Worker validates again.
 */
export const practiceSetFileSchema = z.strictObject({
  title: z.string().trim().min(1).max(practiceSetLimits.title),
  examOnly: z.boolean().default(false),
  questions: z.array(z.strictObject({
    item,
    image: z.strictObject({
      data: imageDataUrl,
      description: imageDescription.default(''),
    }).optional(),
  })).min(1),
})
