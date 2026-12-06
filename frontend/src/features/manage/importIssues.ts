import { draftAnswerIssues, draftQuestionChoices, draftQuestionLimits, draftQuestionTypes, optionLetters, type DraftAnswerIssue, type QuestionType } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string
/** A schema issue of `practiceSetFileSchema`, as the import dialog reads it. */
export interface FileIssue { code: string; path: PropertyKey[]; message: string; maximum?: unknown }

/** An option's letter; options past the last letter, which a file can hold but no question can, by their number. */
const optionName = (index: number) => optionLetters[index] ?? String(index + 1)
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

function answerProblem(issue: DraftAnswerIssue, t: Translate) {
  switch (issue.problem) {
    case 'true_false_answer': return t('importTrueFalseAnswer')
    case 'option_count': return t('importOptionCount', { min: draftQuestionChoices.min, max: draftQuestionChoices.max, count: issue.count })
    case 'option_empty': return t('importOptionEmpty', { letter: optionName(issue.index) })
    case 'option_long': return t('importOptionLong', { letter: optionName(issue.index), limit: draftQuestionLimits.option })
    case 'answer_letters': return t('importAnswerLetters', { answer: issue.answer })
    case 'answer_repeated': return t('importAnswerRepeated', { answer: issue.answer })
    case 'answer_single': return t('importAnswerSingle', { answer: issue.answer })
    case 'answer_range': return t('importAnswerRange', { answer: issue.answer, last: optionLetters[issue.optionCount - 1]! })
  }
}

/**
 * What is wrong with a question's answer for its type and options, in words. The schema checks this rule only once the
 * question's fields are valid, so it is read here from the file for every question with an issue: a question with an
 * empty stem and a true/false answer of "Maybe" reports both.
 */
function answerProblems(question: Record<string, unknown>, t: Translate): string[] {
  const { type, answer, options } = question
  if (typeof answer !== 'string' || !answer.trim() || !draftQuestionTypes.includes(type as QuestionType)) return []
  const choices = options ?? []
  if (!Array.isArray(choices) || choices.some(option => typeof option !== 'string')) return []
  return draftAnswerIssues(type as QuestionType, answer, choices).map(issue => answerProblem(issue, t))
}

/** One field issue of a question in words, or null for the answer rule, which `answerProblems` explains. */
function fieldProblem({ code, path, maximum }: FileIssue, t: Translate): string | null {
  const [field, index, part] = path
  const limit = Number(maximum)
  const long = code === 'too_big'
  if (field === undefined) return code === 'custom' ? null : t('importQuestionNotObject')
  if (field === 'stem') return t(long ? 'importStemLong' : 'importStemEmpty', { limit })
  if (field === 'answer') return t(long ? 'importAnswerLong' : 'importAnswerEmpty', { limit })
  if (field === 'analysis') return long ? t('importAnalysisLong', { limit }) : t('importAnalysisText')
  if (field === 'type') return t('importTypeInvalid', { types: draftQuestionTypes.join(', ') })
  if (field === 'options') return typeof index === 'number' ? t('importOptionText', { letter: optionName(index) }) : t('importOptionsList')
  if (field === 'image') {
    if (index === 'description') return long ? t('importImageDescriptionLong', { limit }) : t('importImageDescriptionText')
    return index === 'data' ? t('importImageData') : t('importImageObject')
  }
  return t('importFieldInvalid', { field: [field, index, part].filter(item => item !== undefined).map(String).join('.') })
}

/** A file-level issue (its title or questions list) in words. */
function fileProblem({ code, path, message, maximum }: FileIssue, t: Translate) {
  const limit = Number(maximum)
  const [field] = path
  if (field === undefined) return t('importNotObject')
  if (field === 'title') return t(code === 'too_big' ? 'importTitleLong' : 'importTitleMissing', { limit })
  if (field === 'questions') return t(code === 'too_big' ? 'importQuestionsMany' : code === 'too_small' ? 'importQuestionsEmpty' : 'importQuestionsMissing', { limit })
  return t('practiceSetImportFileIssue', { field: path.map(String).join('.'), message })
}

/**
 * Every problem `issues` found in the practice set file `file`, in words staff can act on: problems with the file first,
 * then each question's problems in order, one per line ("Question 3: question text is empty").
 */
export function importProblems(file: unknown, issues: readonly FileIssue[], t: Translate) {
  const lines: string[] = []
  const questions = new Map<number, Set<string>>()
  for (const issue of issues) {
    const [root, index, ...rest] = issue.path
    if (root !== 'questions' || typeof index !== 'number') {
      lines.push(fileProblem(issue, t))
      continue
    }
    const problems = questions.get(index) ?? new Set<string>()
    questions.set(index, problems)
    const problem = fieldProblem({ ...issue, path: rest }, t)
    if (problem) problems.add(problem)
  }
  const raw = record(file).questions
  for (const [index, problems] of [...questions].sort(([a], [b]) => a - b)) {
    const question = record(Array.isArray(raw) ? raw[index] : undefined)
    const answer = answerProblems(question, t)
    if (!answer.length && !problems.size) answer.push(t('importAnswerMismatch'))
    for (const problem of [...problems, ...answer]) lines.push(t('importQuestionProblem', { number: index + 1, problem }))
  }
  return lines
}
