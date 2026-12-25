import { z } from 'zod'
import { authoredIdPattern } from '../base/ids.ts'
import { textBodyBytes } from '../base/limits.ts'
import { issueParams } from '../base/schema-issues.ts'

/**
 * The one item model (design/learning.md §6): what a learner answers, wherever it appears (a practice set, an exam's draw,
 * a lesson's question stop, a checkpoint). It is shaped after QTI 3: a prompt, one interaction with the responses it
 * accepts, feedback per response, a hint, and an explanation. Interactions follow QTI's names:
 *
 * - `choice`: choose one option (`multiple` unset: any correct option is right) or several (exactly the correct ones).
 *   True or false is a choice of two options.
 * - `textEntry`: one or more blanks, each typed and matched against its accepted answers (`matchesAccepted`).
 * - `extendedText`: a written answer the tutor judges against the author's reference answer.
 *
 * Every interaction is checked by `scoreResponse`, which the Worker's grading engine (`catalog/questions/grading.ts`) runs for every
 * learner's answer; only a written answer needs the tutor. New interactions (order, match, a number with units and
 * tolerance, a point on an image) join the `interaction` union, the `itemResponse` union and `scoreResponse`.
 *
 * An item has two faces: the whole item, with its key (correct options, accepted answers, the reference, feedback and the
 * explanation), which only its authors and the grading engine read; and its view (`itemView`), which is all a learner gets
 * before they answer.
 */
export const itemLimits = {
  promptChars: 8000, optionChars: 500, feedbackChars: 1000, hintChars: 1000, explanationChars: 8000, referenceChars: 8000,
  /** A choice offers between `min` and `max` options, labelled by `optionLetters` (A–Z). */
  options: { min: 2, max: 26 },
  /** Blanks of a text entry, accepted answers of one blank, and the characters of one accepted answer. */
  blanks: 20, accepted: 10, acceptedChars: 200,
  /**
   * The longest answer any request carries, typed into a blank or written: as long as a reference answer. A written answer
   * is graded by the learner's model, so how long one may be is the account's quota (`LearnerQuotas.answerChars`), at most
   * this.
   */
  responseChars: 8000,
  idChars: 40,
} as const

/** The body limit of a request that answers an item: the longest answer, with the request around it. */
export const answerBodyBytes = textBodyBytes(itemLimits.responseChars)

/** The letters that label a choice's options as learners see them: `A` for the first, one for each option up to the most. */
export const optionLetters: readonly string[] = Array.from({ length: itemLimits.options.max }, (_, index) => String.fromCharCode(65 + index))

const words = (max: number) => z.string().trim().min(1).max(max)
/** Optional words: an empty value is no value, as an editor's empty field is. */
const optionalWords = (max: number) => z.string().trim().max(max).optional().transform(value => value || undefined)
const optionId = z.string().regex(authoredIdPattern).max(itemLimits.idChars)

const choiceOption = z.strictObject({
  /** The option's id, which responses name; options without one are named by their letter (`a` for the first). */
  id: optionId.optional(),
  text: words(itemLimits.optionChars),
  correct: z.boolean().default(false),
  /** What the learner reads when they choose this option. */
  feedback: optionalWords(itemLimits.feedbackChars),
})

const interaction = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('choice'),
    multiple: z.boolean().default(false),
    options: z.array(choiceOption).min(itemLimits.options.min).max(itemLimits.options.max),
  }),
  z.strictObject({
    kind: z.literal('textEntry'),
    /** One entry per blank of the prompt, in order, with the answers it accepts. */
    blanks: z.array(z.strictObject({ accepted: z.array(words(itemLimits.acceptedChars)).min(1).max(itemLimits.accepted) }))
      .min(1).max(itemLimits.blanks),
  }),
  z.strictObject({
    kind: z.literal('extendedText'),
    /** The model answer the tutor judges a written answer against. */
    reference: words(itemLimits.referenceChars),
  }),
])

/** The kinds of interaction an item can have. */
export const interactionKinds = ['choice', 'textEntry', 'extendedText'] as const

/** An item with its key, as stored. */
export interface Item {
  prompt: string
  hint?: string
  explanation?: string
  interaction:
    | { kind: 'choice'; multiple: boolean; options: { id: string; text: string; correct: boolean; feedback?: string }[] }
    | { kind: 'textEntry'; blanks: { accepted: string[] }[] }
    | { kind: 'extendedText'; reference: string }
}

/**
 * An item as authors write it and the site stores it. Options without ids get their letter's (`a`, `b`, …); a choice
 * needs a correct option and distinct option ids.
 */
export const item = z.strictObject({
  /** Markdown with math, as the rest of a lesson or question. */
  prompt: words(itemLimits.promptChars),
  interaction,
  /** A nudge the learner may open before they answer. */
  hint: optionalWords(itemLimits.hintChars),
  /** The worked explanation, read once the item is answered. */
  explanation: optionalWords(itemLimits.explanationChars),
}).transform(({ prompt, interaction: current, hint, explanation }, context): Item => {
  const fields = { prompt, ...hint && { hint }, ...explanation && { explanation } }
  if (current.kind !== 'choice') return { ...fields, interaction: current }
  const options = current.options.map(({ id, feedback, ...option }, index) =>
    ({ id: id ?? optionLetters[index]!.toLowerCase(), ...option, ...feedback && { feedback } }))
  if (new Set(options.map(option => option.id)).size !== options.length) {
    context.addIssue({ code: 'custom', path: ['interaction', 'options'], message: 'Each option needs its own id', params: issueParams('option_ids') })
  }
  if (!options.some(option => option.correct)) {
    context.addIssue({ code: 'custom', path: ['interaction', 'options'], message: 'A choice needs a correct option', params: issueParams('correct_option') })
  }
  return { ...fields, interaction: { ...current, options } }
})
export type ItemInput = z.input<typeof item>

/** An item as a learner sees it before answering: its prompt, hint and interaction, without the key. */
export interface ItemView {
  prompt: string
  hint?: string
  interaction:
    | { kind: 'choice'; multiple: boolean; options: { id: string; text: string }[] }
    | { kind: 'textEntry'; blanks: number }
    | { kind: 'extendedText' }
}

/** What a learner may see of `item` before they answer it. */
export function itemView({ prompt, hint, interaction: current }: Item): ItemView {
  const view = (): ItemView['interaction'] => {
    switch (current.kind) {
      case 'choice': return { kind: 'choice', multiple: current.multiple, options: current.options.map(({ id, text }) => ({ id, text })) }
      case 'textEntry': return { kind: 'textEntry', blanks: current.blanks.length }
      case 'extendedText': return { kind: 'extendedText' }
    }
  }
  return { prompt, ...hint && { hint }, interaction: view() }
}

/**
 * A learner's response to an item, by its interaction: the options chosen (in a canonical order, so the same choice is
 * the same response), each blank's value, or the written answer.
 */
export const itemResponse = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('choice'), selected: z.array(optionId).min(1).max(itemLimits.options.max).transform(ids => [...ids].sort()) }),
  z.strictObject({
    kind: z.literal('textEntry'),
    values: z.array(z.string().trim().max(itemLimits.responseChars)).min(1).max(itemLimits.blanks)
      .refine(values => values.some(Boolean), { message: 'Fill at least one blank', params: issueParams('blanks_empty') }),
  }),
  z.strictObject({ kind: z.literal('extendedText'), text: words(itemLimits.responseChars) }),
])
export type ItemResponse = z.output<typeof itemResponse>

/** A response `item` accepts, as its author would give it: the correct options (one of them for a choose-one), each blank's first accepted answer, or the reference. */
export function rightResponse({ interaction: current }: Item): ItemResponse {
  if (current.kind === 'textEntry') return { kind: 'textEntry', values: current.blanks.map(blank => blank.accepted[0]!) }
  if (current.kind === 'extendedText') return { kind: 'extendedText', text: current.reference }
  const correct = current.options.filter(option => option.correct).map(option => option.id).sort()
  return { kind: 'choice', selected: current.multiple ? correct : correct.slice(0, 1) }
}

/** Full-width ASCII (U+FF01..U+FF5E) and the ideographic space as their half-width forms. */
const halfWidth = (text: string) => text
  .replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  .replace(/　/g, ' ')

/** What only ends a sentence, and what may also be part of an answer, as in `n!`. Both as `halfWidth` leaves them. */
const [sentenceEnd, anyEnd] = [/[。.,;、:]+$/, /[。.,;、:!?]+$/]

/** A typed answer without its presentation: width, case and repeated spaces. Empty means no answer. */
const typed = (text: string) => halfWidth(text).trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Whether a typed `value` is one of the `accepted` answers, ignoring presentation and the punctuation after it, so a
 * learner who typed the right word with a trailing 。 or in full-width letters is right. A `!` or `?` that ends the
 * accepted answer is part of it: `n` is not `n!`. An empty value never matches.
 */
function matchesAccepted(value: string, accepted: readonly string[]) {
  const answer = typed(value)
  const without = (text: string, end: RegExp) => text.replace(end, '').trim()
  return answer !== '' && accepted.map(typed).some(form => {
    const right = without(form, sentenceEnd)
    return answer === form || (right !== '' && (without(answer, sentenceEnd) === right || without(answer, anyEnd) === right))
  })
}

/**
 * Whether `response` answers `item` correctly: true or false for the interactions code checks, 'judge' for a written
 * answer, which only the tutor can judge, and null when it is no response to this item (another interaction, an option
 * it does not have or twice, several options for a choose-one, or another number of blanks).
 */
export function scoreResponse(item: Item, response: ItemResponse): boolean | 'judge' | null {
  const current = item.interaction
  switch (response.kind) {
    case 'choice': {
      if (current.kind !== 'choice') return null
      const chosen = new Set(response.selected)
      const known = new Set(current.options.map(option => option.id))
      if (chosen.size !== response.selected.length || response.selected.some(id => !known.has(id))) return null
      if (!current.multiple && chosen.size > 1) return null
      const correct = current.options.filter(option => option.correct).map(option => option.id)
      if (!current.multiple) return correct.includes(response.selected[0]!)
      return chosen.size === correct.length && correct.every(id => chosen.has(id))
    }
    case 'textEntry':
      if (current.kind !== 'textEntry' || response.values.length !== current.blanks.length) return null
      return current.blanks.every((blank, index) => matchesAccepted(response.values[index]!, blank.accepted))
    case 'extendedText':
      return current.kind === 'extendedText' ? 'judge' : null
  }
}

/** The author's feedback on `response`: the feedback of each option chosen, in option order. */
export function responseFeedback(item: Item, response: ItemResponse): string[] {
  const current = item.interaction
  if (current.kind !== 'choice' || response.kind !== 'choice') return []
  return current.options.flatMap(option => response.selected.includes(option.id) && option.feedback ? [option.feedback] : [])
}

/** Option `index` of a choice as a Markdown list item, with its letter. */
const lettered = (text: string, index: number) => `- ${optionLetters[index]}. ${text}`

/** An item as text, as the tutor, search and screen readers read it: its prompt, then a choice's options with their letters. */
export function itemText(item: Item | ItemView): string {
  const current = item.interaction
  return [item.prompt, current.kind === 'choice' ? current.options.map((option, index) => lettered(option.text, index)).join('\n') : '']
    .filter(Boolean).join('\n\n')
}

/** A response in Markdown as the learner gave it: each option chosen with its letter, each blank's value, or what they wrote. */
export function responseText(item: Item | ItemView, response: ItemResponse): string {
  const current = item.interaction
  switch (response.kind) {
    case 'choice':
      return current.kind === 'choice'
        ? current.options.flatMap((option, index) => response.selected.includes(option.id) ? [lettered(option.text, index)] : []).join('\n')
        : ''
    case 'textEntry': return response.values.length === 1 ? response.values[0]! : response.values.map((value, index) => `${index + 1}. ${value}`).join('\n')
    case 'extendedText': return response.text
  }
}

/** The item's answer in Markdown: its correct options with their letters, each blank's accepted answers, or the reference answer. */
export function solutionText(item: Item): string {
  const current = item.interaction
  switch (current.kind) {
    case 'choice': return current.options.flatMap((option, index) => option.correct ? [lettered(option.text, index)] : []).join('\n')
    case 'textEntry': {
      const answers = current.blanks.map(blank => blank.accepted.join(' / '))
      return answers.length === 1 ? answers[0]! : answers.map((answer, index) => `${index + 1}. ${answer}`).join('\n')
    }
    case 'extendedText': return current.reference
  }
}
