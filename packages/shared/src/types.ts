export const QuestionType = {
  SingleChoice: 'single_choice',
  MultiChoice: 'multi_choice',
  TrueFalse: 'true_false',
  FillBlank: 'fill_blank',
  ShortAnswer: 'short_answer',
} as const
export type QuestionType = (typeof QuestionType)[keyof typeof QuestionType]

export const Difficulty = {
  Easy: 'easy',
  Medium: 'medium',
  Hard: 'hard',
} as const
export type Difficulty = (typeof Difficulty)[keyof typeof Difficulty]

export interface Question {
  id: string
  type: QuestionType
  stem: string
  options: string[]
  answer: string
  analysis: string
}

/** True/false questions store `True` or `False` as their answer; learners answer with option A (true) or B (false). */
export const trueFalseAnswers = { A: 'True', B: 'False' } as const

export function trueFalseOption(answer: string): 'A' | 'B' {
  return answer === trueFalseAnswers.A ? 'A' : 'B'
}

/**
 * Whether `letters` answers a choice question with `optionCount` options: distinct option letters from A to H, each naming
 * an option, and exactly one for a single-choice question.
 */
export function isChoiceAnswer(letters: string, type: typeof QuestionType.SingleChoice | typeof QuestionType.MultiChoice, optionCount: number) {
  return /^[A-H]+$/.test(letters) && new Set(letters).size === letters.length &&
    (type === QuestionType.MultiChoice || letters.length === 1) &&
    [...letters].every(letter => letter.charCodeAt(0) - 65 < optionCount)
}

export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'none'
