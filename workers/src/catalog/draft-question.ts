import { z } from 'zod'
import { draftQuestionChoices, draftQuestionLimits, draftQuestionTypes, QuestionType } from '@testready/shared'

/** A letter label such as `A.`, `(B)` or `C、` in imported or generated options. */
const optionLabel = /^\s*[（(]?\s*[A-Ha-h]\s*[.、．:：)）]\s*/

export const draftQuestionSchema = z.object({
  type: z.enum(draftQuestionTypes),
  stem: z.string().trim().min(1).max(draftQuestionLimits.stem),
  answer: z.string().trim().min(1).max(draftQuestionLimits.answer),
  analysis: z.string().trim().max(draftQuestionLimits.analysis),
  options: z.array(z.string()),
}).transform(({ type, stem, answer, analysis, options }, context) => {
  const invalid = () => {
    context.addIssue({ code: 'custom', message: 'The options and answer must match the question type.' })
    return z.NEVER
  }
  if (type === QuestionType.TrueFalse) {
    const canonical = answer.toLowerCase() === 'true' ? 'True' : answer.toLowerCase() === 'false' ? 'False' : null
    return canonical ? { type, stem, options: [], answer: canonical, analysis } : invalid()
  }
  if (type === QuestionType.FillBlank || type === QuestionType.ShortAnswer) {
    return { type, stem, options: [], answer, analysis }
  }
  if (options.length < draftQuestionChoices.min || options.length > draftQuestionChoices.max ||
      options.some(option => !option.trim() || option.length > draftQuestionLimits.option)) return invalid()
  const choices = answer.toUpperCase().replace(/[\s,]/g, '')
  if (!/^[A-H]+$/.test(choices) || (type === QuestionType.SingleChoice && choices.length !== 1) ||
    new Set(choices).size !== choices.length || [...choices].some(choice => choice.charCodeAt(0) - 65 >= options.length)) return invalid()

  return { type, stem, options: options.map(option => option.replace(optionLabel, '').trim() || option.trim()),
    answer: [...choices].sort().join(''), analysis }
})

export function readDraftQuestion(value: unknown) {
  const parsed = draftQuestionSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
