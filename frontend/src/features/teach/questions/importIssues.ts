import { interactionKinds, itemLimits, optionLetters } from '@testready/shared'
import { schemaIssueText, type SchemaIssue } from '@/app/requests/schemaIssues'
import type { useI18nStore } from '@/i18n/store'

type I18n = ReturnType<typeof useI18nStore>

/** An option's letter; options past the last letter, which a file can hold but no question can, by their number. */
const optionName = (index: unknown) => typeof index === 'number' ? optionLetters[index] ?? String(index + 1) : ''
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** A field the format does not have, by its name and where it is: the entry that holds it is otherwise as it should be. */
const unknownField = (issue: SchemaIssue, i18n: I18n) => {
  const message = schemaIssueText(issue, i18n)
  return issue.path.length ? i18n.t('practiceSetImportFileIssue', { field: issue.path.map(String).join('.'), message }) : message
}

/** One issue of a question's choice options in words: the `options` path below the interaction. */
function optionProblem(issue: SchemaIssue, options: unknown, i18n: I18n) {
  const { code, path, maximum } = issue
  const { t } = i18n
  const [index, field] = path
  const limit = Number(maximum)
  if (index === undefined) {
    if (code === 'too_small' || code === 'too_big') {
      const found = Array.isArray(options) ? options.length : 0
      return t('importOptionCount', { min: itemLimits.options.min, found }, itemLimits.options.max)
    }
    if (code === 'custom') return schemaIssueText(issue, i18n)
    return t('importOptionsList')
  }
  if (field === 'text') return code === 'too_big' ? t('importOptionLong', { letter: optionName(index) }, limit) : t('importOptionEmpty', { letter: optionName(index) })
  if (field === 'feedback') return t('importOptionFeedbackLong', { letter: optionName(index) }, limit)
  return t('importOptionText', { letter: optionName(index) })
}

/** One issue of a question's item in words: the path below `item`. */
function itemProblem(issue: SchemaIssue, item: Record<string, unknown>, i18n: I18n): string {
  const { code, path, maximum } = issue
  const { t } = i18n
  const [field, part, ...rest] = path
  const limit = Number(maximum)
  const long = code === 'too_big'
  if (field === undefined) return t('importQuestionNotObject')
  if (field === 'prompt') return long ? t('importPromptLong', limit) : t('importPromptEmpty')
  if (field === 'hint') return t('importHintLong', limit)
  if (field === 'explanation') return long ? t('importExplanationLong', limit) : t('importExplanationText')
  if (field === 'interaction') {
    if (part === 'options') return optionProblem({ ...issue, path: rest }, record(item.interaction).options, i18n)
    if (part === 'blanks') return t('importBlanks', itemLimits.blanks)
    if (part === 'reference') return long ? t('importAnswerLong', limit) : t('importAnswerEmpty')
    return t('importInteractionInvalid', { kinds: interactionKinds.join(', ') })
  }
  return t('importFieldInvalid', { field: path.map(String).join('.') })
}

/** One issue of a question in words: the path below the question. */
function questionProblem(issue: SchemaIssue, question: Record<string, unknown>, i18n: I18n): string {
  const { code, path, maximum } = issue
  const { t } = i18n
  const [field, part] = path
  if (field === undefined) return t('importQuestionNotObject')
  if (field === 'item') return itemProblem({ ...issue, path: path.slice(1) }, record(question.item), i18n)
  if (field === 'image') {
    if (part === 'description') return code === 'too_big' ? t('importImageDescriptionLong', Number(maximum)) : t('importImageDescriptionText')
    return part === 'data' ? t('importImageData') : t('importImageObject')
  }
  return t('importFieldInvalid', { field: path.map(String).join('.') })
}

/** A file-level issue (its title or questions list) in words. */
function fileProblem(issue: SchemaIssue, i18n: I18n) {
  const { code, path, maximum } = issue
  const { t } = i18n
  const limit = Number(maximum)
  const [field] = path
  if (field === undefined) return t('importNotObject')
  if (field === 'title') return code === 'too_big' ? t('importTitleLong', limit) : t('importTitleMissing')
  if (field === 'questions') return code === 'too_big' ? t('importQuestionsMany', limit) : t(code === 'too_small' ? 'importQuestionsEmpty' : 'importQuestionsMissing')
  return t('practiceSetImportFileIssue', { field: path.map(String).join('.'), message: schemaIssueText(issue, i18n) })
}

/**
 * Every problem `issues` found in the practice set file `file`, in words staff can act on: problems with the file first,
 * then each question's problems in order, one per line ("Question 3: question text is empty").
 */
export function importProblems(file: unknown, issues: readonly SchemaIssue[], i18n: I18n) {
  const lines: string[] = []
  const questions = new Map<number, Set<string>>()
  const raw = record(file).questions
  for (const issue of issues) {
    const [root, index, ...rest] = issue.path
    const unknown = issue.code === 'unrecognized_keys'
    if (root !== 'questions' || typeof index !== 'number') {
      lines.push(unknown ? unknownField(issue, i18n) : fileProblem(issue, i18n))
      continue
    }
    const problems = questions.get(index) ?? new Set<string>()
    questions.set(index, problems)
    problems.add(unknown ? unknownField({ ...issue, path: rest }, i18n) : questionProblem({ ...issue, path: rest }, record(Array.isArray(raw) ? raw[index] : undefined), i18n))
  }
  for (const [index, problems] of [...questions].sort(([a], [b]) => a - b)) {
    for (const problem of problems) lines.push(i18n.t('importQuestionProblem', { number: index + 1, problem }))
  }
  return lines
}
