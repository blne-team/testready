import { z } from 'zod'
import { draftQuestionChoices, draftQuestionLimits, draftQuestionTypes, optionLetters, practiceSetLimits } from './saas.ts'
import { QuestionType, trueFalseAnswers } from './types.ts'
import { questionImageLimits } from './practice.ts'
import { uuidPattern } from './ids.ts'
import { rasterDataUrl } from './tutor-media.ts'

/** A letter label such as `A.`, `(B)` or `C、` in imported or generated options. */
const optionLabel = new RegExp(`^\\s*[（(]?\\s*[${optionLetters.join('')}]\\s*[.、．:：)）]\\s*`, 'i')

type ChoiceType = typeof QuestionType.SingleChoice | typeof QuestionType.MultiChoice

/** The stored true/false answer a typed answer names, in any case: `TRUE` names `True`. */
const trueFalseAnswer = (answer: string) => Object.values(trueFalseAnswers).find(value => value.toLowerCase() === answer.trim().toLowerCase())

/** The option letters a choice answer names, written with any case, spaces or commas: `a, c` names `AC`. */
const choiceLetters = (answer: string) => answer.toUpperCase().replace(/[\s,]/g, '')

/** What makes a question's answer or options wrong for its type; `canonicalDraftQuestion` accepts a question with none. */
export type DraftAnswerIssue =
  | { problem: 'true_false_answer' }
  | { problem: 'option_count'; count: number }
  | { problem: 'option_empty' | 'option_long'; index: number }
  | { problem: 'answer_letters' | 'answer_repeated' | 'answer_single'; answer: string }
  | { problem: 'answer_range'; answer: string; optionCount: number }

function choiceIssue(letters: string, type: ChoiceType, optionCount: number): DraftAnswerIssue | null {
  if (!letters || [...letters].some(letter => !optionLetters.includes(letter))) return { problem: 'answer_letters', answer: letters }
  if (new Set(letters).size !== letters.length) return { problem: 'answer_repeated', answer: letters }
  if (type === QuestionType.SingleChoice && letters.length > 1) return { problem: 'answer_single', answer: letters }
  if ([...letters].some(letter => optionLetters.indexOf(letter) >= optionCount)) return { problem: 'answer_range', answer: letters, optionCount }
  return null
}

/**
 * Whether `letters` answers a choice question with `optionCount` options: distinct option letters, each naming an option,
 * and exactly one for a single-choice question.
 */
export function isChoiceAnswer(letters: string, type: ChoiceType, optionCount: number) {
  return choiceIssue(letters, type, optionCount) === null
}

/** Every way a question's answer and options break the rule for its type, as `canonicalDraftQuestion` applies it. */
export function draftAnswerIssues(type: QuestionType, answer: string, options: readonly string[]): DraftAnswerIssue[] {
  if (type === QuestionType.TrueFalse) return trueFalseAnswer(answer) ? [] : [{ problem: 'true_false_answer' }]
  if (type !== QuestionType.SingleChoice && type !== QuestionType.MultiChoice) return []
  const issues: DraftAnswerIssue[] = []
  if (options.length < draftQuestionChoices.min || options.length > draftQuestionChoices.max) issues.push({ problem: 'option_count', count: options.length })
  options.forEach((option, index) => {
    if (!option.trim()) issues.push({ problem: 'option_empty', index })
    else if (option.length > draftQuestionLimits.option) issues.push({ problem: 'option_long', index })
  })
  const choice = choiceIssue(choiceLetters(answer), type, options.length)
  // An answer that is not letters is shown as written; with no options at all, the option count says what is wrong.
  if (choice?.problem === 'answer_letters') issues.push({ ...choice, answer: answer.trim() })
  else if (choice && (choice.problem !== 'answer_range' || options.length)) issues.push(choice)
  return issues
}

/** The fields of a question as staff type it in the editor, before `canonicalDraftQuestion`. */
export const draftQuestionFields = z.object({
  type: z.enum(draftQuestionTypes),
  stem: z.string().trim().min(1).max(draftQuestionLimits.stem),
  answer: z.string().trim().min(1).max(draftQuestionLimits.answer),
  analysis: z.string().trim().max(draftQuestionLimits.analysis),
  options: z.array(z.string()),
})

type DraftQuestionFields = z.output<typeof draftQuestionFields>

/**
 * Canonicalizes validated question fields while carrying through the caller's id or image. Each `draftAnswerIssues`
 * problem becomes a custom issue with the problem in its `params`.
 */
export function canonicalDraftQuestion<T extends DraftQuestionFields>(question: T, context: z.RefinementCtx):
  Omit<T, 'answer' | 'options'> & Pick<DraftQuestionFields, 'answer' | 'options'> {
  const { type, answer, options } = question
  const issues = draftAnswerIssues(type, answer, options)
  if (issues.length) {
    for (const issue of issues) context.addIssue({ code: 'custom', message: 'The options and answer must match the question type.', params: issue })
    return z.NEVER
  }
  if (type === QuestionType.TrueFalse) return { ...question, options: [], answer: trueFalseAnswer(answer)! }
  if (type === QuestionType.FillBlank || type === QuestionType.ShortAnswer) return { ...question, options: [] }
  return { ...question, options: options.map(option => option.trim()), answer: [...choiceLetters(answer)].sort().join('') }
}

/**
 * Options a file or a model wrote with letter labels such as `A.`, which the app shows itself. Options staff type are
 * kept as written, so `B. Franklin` stays intact once imported.
 */
const labelledOptions = z.array(z.string()).transform(options => options.map(option => option.replace(optionLabel, '').trim() || option.trim()))

/** A question a model generated, without its id or image, in the form used by grading. */
export const draftQuestionSchema = draftQuestionFields.extend({ options: labelledOptions }).transform(canonicalDraftQuestion)

const imageDescription = z.string().trim().max(questionImageLimits.descriptionChars)

/** A stored question image: its id and the text description that screen readers and the tutor use in its place. */
export const questionImageSchema = z.strictObject({ id: z.string().regex(uuidPattern), description: imageDescription })

/** The size in bytes of a practice set's questions as stored, which `practiceSetLimits.bytes` caps. */
export function practiceSetBytes(questions: unknown[]) {
  return new TextEncoder().encode(JSON.stringify(questions)).length
}

/**
 * A practice set file staff import: a title and its questions, each with an optional image as
 * a base64 data URL. The importer stores each image before it saves the set, which the Worker validates again.
 */
export const practiceSetFileSchema = z.object({
  title: z.string().trim().min(1).max(practiceSetLimits.title),
  questions: z.array(z.object({
    ...draftQuestionFields.shape,
    analysis: draftQuestionFields.shape.analysis.default(''),
    options: labelledOptions.default([]),
    image: z.object({
      data: z.string().refine(data => rasterDataUrl(data) !== undefined),
      description: imageDescription.default(''),
    }).optional(),
  }).transform(canonicalDraftQuestion)).min(1).max(practiceSetLimits.questions),
})
