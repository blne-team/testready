import { draftQuestionLimits, draftQuestionTypes } from '../../../packages/shared/src/saas'
import { QuestionType, type Question } from '../../../packages/shared/src/types'

/** A letter label such as `A.`, `(B)` or `C、` that models and imports put before option text; the UI adds its own. */
const optionLabel = /^\s*[（(]?\s*[A-Ha-h]\s*[.、．:：)）]\s*/

export function readDraftQuestion(value: unknown): Omit<Question, 'id'> | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const type = draftQuestionTypes.find(candidate => candidate === raw.type)
  const stem = typeof raw.stem === 'string' ? raw.stem.trim() : ''
  const answer = typeof raw.answer === 'string' ? raw.answer.trim() : ''
  const analysis = typeof raw.analysis === 'string' ? raw.analysis.trim() : null
  if (!type || !stem || stem.length > draftQuestionLimits.stem || !answer || answer.length > draftQuestionLimits.answer ||
    analysis === null || analysis.length > draftQuestionLimits.analysis || !Array.isArray(raw.options)) return null

  if (type === QuestionType.TrueFalse) {
    const canonical = answer.toLowerCase() === 'true' ? 'True' : answer.toLowerCase() === 'false' ? 'False' : null
    return canonical ? { type, stem, options: [], answer: canonical, analysis } : null
  }
  if (type === QuestionType.FillBlank || type === QuestionType.ShortAnswer) {
    return { type, stem, options: [], answer, analysis }
  }

  const options = raw.options
  if (options.length < 2 || options.length > 8 ||
    !options.every(option => typeof option === 'string' && option.trim() && option.length <= draftQuestionLimits.option)) return null
  const choices = answer.toUpperCase().replace(/[\s,]/g, '')
  if (!/^[A-H]+$/.test(choices) || (type === QuestionType.SingleChoice && choices.length !== 1) ||
    new Set(choices).size !== choices.length || [...choices].some(choice => choice.charCodeAt(0) - 65 >= options.length)) return null
  return { type, stem, options: options.map(option => option.replace(optionLabel, '').trim() || option.trim()), answer: [...choices].sort().join(''), analysis }
}
