import { dayMs, minuteMs } from './limits.ts'
import type { Item, ItemResponse } from './item.ts'
import type { LearnerQuestion } from './question.ts'
import type { PaidContent } from './collection-preview.ts'

/** A release of a practice set: its slug and version. */
export interface CatalogVersion {
  slug: string
  version: number
}

/** A practice set the learner can practise, at its latest release. */
export interface CatalogSet extends CatalogVersion {
  requiresAiGrading: boolean
  title: string
  questionCount: number
  collectionTitle: string
  /** The learner's open mistakes among this set's questions (`openMistake`), which practising mistakes asks. */
  mistakeCount: number
  /** Set when the learner sees the set through its collection's free preview but cannot practise it. */
  paid: PaidContent | null
}

/** A page of the practice sets on offer (`GET /catalog/sets?cursor=`), with the cursor of the next, null on the last. */
export interface CatalogSetPage {
  sets: CatalogSet[]
  nextCursor: string | null
}

/**
 * How a practice attempt picks and orders its questions: the whole set in set order, a random draw from it, or the
 * learner's open mistakes among them, in set order. A learning's mistakes are practised in the mode `mistakes` too.
 */
export const practiceModes = ['sequential', 'random', 'mistakes'] as const
export type PracticeMode = typeof practiceModes[number]

/**
 * A learner's mistakes: an item's mistake is open while their latest graded answer to it, in any attempt, is wrong; a
 * later right answer closes it. A practice set's list holds its questions' open mistakes; a learning's list those of its
 * lectures' question stops and checkpoint questions. A list, and an attempt practising it, holds at most `listed` of them.
 * A Mistake board's notes name where each mistake is from with a label of at most `sourceLabelChars`.
 */
export const mistakeLimits = { listed: 100, sourceLabelChars: 80 } as const

/** How long the receipt of an attempt command answers a retry with the same mutation ID; a later retry is a new command. */
export const attemptReceiptLimits = { keptMs: 7 * dayMs } as const

/** How many questions a random draw may take; a draw larger than the set takes all of it, shuffled. */
export const practiceDrawSizes = [10, 25, 50, 100] as const

/** A question image, a stored image (at most `wholeUploadBytes`): `descriptionChars` caps its text description. */
export const questionImageLimits = { descriptionChars: 2000 } as const

/**
 * A mock exam staff define on a collection: `minutes` to answer, the score in percent that passes, and the questions drawn
 * at random from each section's practice set. Exams take `examLimits.sections` sets and `examLimits.questions` questions at
 * most; a learner has `examLimits.minutes` at most.
 */
export const examLimits = { title: 150, sections: 50, questions: 1000, minutes: 1440, passPercent: 100 } as const
/** A timed exam's clock warns the learner once less than `lowMs` remains, and urgently once less than `urgentMs` does. */
export const examClockWarnings = { lowMs: 5 * minuteMs, urgentMs: minuteMs } as const
/** The time and pass mark a new exam starts from, within `examLimits`. */
export const examDefaults = { minutes: 60, passPercent: 70 } as const

/** One section of an exam: `count` questions drawn from the latest release of the collection's practice set `setId`. */
interface ExamSection {
  setId: string
  count: number
}

/** An exam as staff write it. */
export interface ExamInput {
  title: string
  minutes: number
  passPercent: number
  sections: ExamSection[]
}

/** An exam's draft in the manager workspace, and the revision learners take when it is published. */
export interface ExamDraft extends ExamInput {
  id: string
  collectionId: string
  revision: number
  publishedRevision: number | null
}

export type ExamSummary = Omit<ExamDraft, 'sections'> & { questionCount: number }
/** An exam's draft as saving it answers: the draft, and how many questions it draws. */
export type SavedExam = ExamDraft & Pick<ExamSummary, 'questionCount'>

/**
 * A practice set of the collection an exam can draw from: its latest release, how many questions it has, and whether it
 * is for exams only (`PracticeSetSummary.examOnly`), so learners meet its questions in exams alone.
 */
export interface ExamSetChoice {
  id: string
  title: string
  questionCount: number
  examOnly: boolean
}

/**
 * A published exam the learner can take, at its published revision. `questionCount` is what an attempt asks now: each
 * section's count, or all of its set when the set has fewer. `latestAttempt` is the learner's newest attempt at it.
 */
export interface LearnerExam {
  id: string
  revision: number
  title: string
  collectionTitle: string
  minutes: number
  passPercent: number
  questionCount: number
  requiresAiGrading: boolean
  /** Set when the learner sees the exam through its collection's free preview but cannot take it. */
  paid: PaidContent | null
  latestAttempt: {
    id: string
    status: 'in_progress' | 'completed'
    /** The questions the attempt asks, which may differ from the exam's count today. */
    questionCount: number
    /** 0 while in progress. */
    correct: number
    passed: boolean | null
    /** Milliseconds left when the Worker answered; 0 once over. */
    remainingMs: number
    updatedAt: number
  } | null
}

/** A page of the exams the learner can take (`GET /exams?cursor=`), with the cursor of the next, null on the last. */
export interface LearnerExamPage {
  exams: LearnerExam[]
  nextCursor: string | null
}

/**
 * What an attempt runs: a practice mode, an exam's draw, or a lesson's question stops at one published revision, which
 * Learning records as the learner answers them and Practice never lists.
 */
export type AttemptMode = PracticeMode | 'exam' | 'lesson'

/** The exam an attempt takes, under the terms it started with. */
export interface AttemptExam {
  id: string
  passPercent: number
  /** When the attempt started, in epoch milliseconds. */
  startedAt: number
  /** When the attempt ends by itself, in epoch milliseconds; the Worker refuses answers from then on. */
  deadlineAt: number
  /** When the attempt ended: when it was submitted, or its deadline; null while in progress. */
  finishedAt: number | null
  /** Milliseconds left when the Worker answered, 0 once the attempt is over; count down from it, not the device clock. */
  remainingMs: number
  /** Whether the score reached the pass mark, once the attempt is over; unanswered questions count as wrong. */
  passed: boolean | null
}

/**
 * What an attempt asks from: a practice attempt pins one practice set release; practising a learning's mistakes asks its
 * open mistakes; an exam attempt draws from the sets of its exam's sections, with a deadline, and shows no verdicts until
 * it is over.
 */
type AttemptSource =
  | { mode: PracticeMode; set: CatalogVersion; learning: null; exam: null }
  | { mode: 'mistakes'; set: null; learning: { id: string }; exam: null }
  | { mode: 'exam'; set: null; learning: null; exam: AttemptExam }

interface AttemptFields {
  id: string
  /** The practice set's title, the learning's, or the exam's. */
  title: string
  questionCount: number
  /** Whether a lecture checkpoint started the attempt; a checkpoint finishes only once every question is answered. */
  checkpoint: boolean
  /** An exam attempt is completed once submitted or once its deadline passes. */
  status: 'in_progress' | 'completed'
  position: number
  answered: number
  /** Correct answers; 0 while an exam is in progress, which shows no verdicts. */
  correct: number
  updatedAt: number
  canOpen: boolean
  /** The lecture whose checkpoint started the attempt, while the learner can still open it. */
  lecture: { id: string; learningId: string; title: string } | null
}

export type AttemptSummary = AttemptFields & AttemptSource

/**
 * The verdict on an answer. `key` is the item with its key (its correct options or accepted answers, its reference answer,
 * the feedback of each option and the explanation) and `aiFeedback` the tutor's judgement of a written answer: both only
 * for a learner with `practice.answers`, null and absent without it, when an answer is only right or wrong.
 */
interface AnswerFeedback {
  correct: boolean
  key: Item | null
  aiFeedback?: string
}

export interface SavedQuestion {
  state: 'available'
  position: number
  question: LearnerQuestion
  /** The lecture whose lesson asks the question, in a learning's mistakes; null for a practice set's question. */
  lecture: { id: string; title: string } | null
  /** The learner's answer, null until they give one. */
  response: ItemResponse | null
  /**
   * The verdict: in practice once the question is answered; in an exam once the attempt is over, for unanswered questions
   * too (as wrong).
   */
  feedback: AnswerFeedback | null
}

export type AttemptSlot = SavedQuestion | { state: 'unavailable'; position: number }

export type SavedAttempt = AttemptSummary & {
  revision: number
  currentQuestion: AttemptSlot | null
  /**
   * The positions of an exam the learner has answered, for its question navigator (an exam asks at most
   * `examLimits.questions`); empty for other attempts.
   */
  answeredPositions: number[]
}

/**
 * A page of a finished attempt's review (`GET /practice/attempts/:id/review?cursor=`), in order: every answered question of
 * a practice attempt, every question of an exam, with its verdict. At most `pageLimits.reviewQuestions` questions, fewer
 * once the page holds `pageLimits.reviewBytes` of them (at least one); `nextCursor` is null on the last page.
 */
export interface AttemptReviewPage {
  questions: AttemptSlot[]
  nextCursor: string | null
}

export interface AttemptPage {
  accountId: string
  attempts: AttemptSummary[]
  nextCursor: string | null
}

export type AttemptAction =
  | { type: 'answer'; questionId: string; response: ItemResponse }
  | { type: 'move'; position: number }
  | { type: 'finish' }

export interface AttemptCommand {
  expectedRevision: number
  mutationId: string
  action: AttemptAction
}
