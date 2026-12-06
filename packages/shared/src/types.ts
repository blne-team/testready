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

/** A question's image, stored privately, with the text description that screen readers and the tutor read instead. */
export interface QuestionImage {
  id: string
  description: string
}

export interface Question {
  id: string
  type: QuestionType
  stem: string
  options: string[]
  answer: string
  analysis: string
  image?: QuestionImage
}

/** True/false questions store `True` or `False` as their answer; learners answer with option A (true) or B (false). */
export const trueFalseAnswers = { A: 'True', B: 'False' } as const

export function trueFalseOption(answer: string): 'A' | 'B' {
  return answer === trueFalseAnswers.A ? 'A' : 'B'
}
