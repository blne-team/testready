import type { Question, SavedQuestion } from '@testready/shared'

/** Adapts an attempt's protected question projection for QuestionCard. */
export function savedQuestionDisplay(entry: SavedQuestion): Question {
  return { ...entry.question, answer: entry.feedback?.answer ?? '', analysis: entry.feedback?.analysis ?? '' }
}
