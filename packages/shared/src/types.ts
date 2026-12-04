export enum QuestionType {
  SingleChoice = 'single_choice',
  MultiChoice = 'multi_choice',
  TrueFalse = 'true_false',
  FillBlank = 'fill_blank',
  ShortAnswer = 'short_answer',
}

export enum Difficulty {
  Easy = 'easy',
  Medium = 'medium',
  Hard = 'hard',
}

export interface QuestionImage {
  /** Content hash (sha256 hex). Image bytes live in IndexedDB under this id. */
  id: string
  mime: 'image/jpeg' | 'image/png'
  width: number
  height: number
}

export interface QuestionMedia {
  /** QuestionImage.id — bytes are stored locally, never in localStorage. */
  id: string
  /** Which field the image belongs to. */
  target: 'stem' | 'option'
  /** Zero-based option index when target === 'option'. */
  optionIndex?: number
}

export interface Question {
  id: string
  type: QuestionType
  stem: string
  options: string[]
  answer: string
  analysis: string
  aiAnalysis?: string
  score?: number
  subject?: string
  chapter?: string
  difficulty?: Difficulty
  media?: QuestionMedia[]
}

export type PracticeMode = 'sequential' | 'random' | 'mock' | 'wrong'

export interface ExamParams {
  question_types: QuestionType[]
  count: number
  type_counts?: Record<string, number>
  difficulty: Difficulty
  language: string
  topic_filter?: string
  auto_chapter?: boolean
  chapter_names?: string[]
  text?: string
  batch_index?: number
  batch_total?: number
  source_name?: string
  custom_prompt?: string
  max_tokens?: number
}


export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'none'

export interface JudgeResult {
  correct: boolean
  feedback: string
}

