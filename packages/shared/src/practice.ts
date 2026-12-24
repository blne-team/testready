import type { Authoring, ItemPage } from './authored.ts'
import type { LearningPlace } from './course.ts'
import { dayMs, minuteMs } from './limits.ts'
import type { Item, ItemResponse } from './item.ts'
import type { LearnerQuestion } from './question.ts'
import type { PaidContent } from './collection-preview.ts'

/** One release of a practice set. */
export interface SetRelease {
  setId: string
  version: number
}

/**
 * A practice set as Practice offers it (`GET …/practice/sets`), at its newest release. `mistakeCount` is how many of its
 * questions practising mistakes would ask. `running` is the attempt at it the learner has not finished.
 */
export interface LearnerSet {
  id: string
  title: string
  collection: { id: string; title: string }
  questionCount: number
  /** Whether a question takes a written answer, which the learner's AI allowance grades. */
  requiresAiGrading: boolean
  mistakeCount: number
  running: { id: string; answered: number; questionCount: number } | null
  can: { practise: boolean }
  /** Set when the learner may know of the set but not open it. */
  paid: PaidContent | null
}

/** How practising a set picks and orders its questions: all in the set's order, in random order, or the learner's open mistakes. */
export const practiceModes = ['sequential', 'random', 'mistakes'] as const
export type PracticeMode = typeof practiceModes[number]

/**
 * What an attempt asks its questions from: a practice set, the checkpoint of a lecture, the learner's open mistakes in a
 * learning, an exam, or a lesson as it is studied. Learning records a lesson's, and Practice never lists it.
 */
export type AttemptKind = 'set' | 'checkpoint' | 'mistakes' | 'exam' | 'lesson'

/**
 * What `PUT …/practice/attempts/:id` starts: practising a set at its newest release, a lecture's checkpoint, the open
 * mistakes of a learning, or an exam at the revision whose terms the learner read. `count` asks at most that many.
 */
export type AttemptStart =
  | { kind: 'set'; setId: string; mode: PracticeMode; count?: number }
  | { kind: 'checkpoint'; lectureId: string }
  | { kind: 'mistakes'; learningId: string; count?: number }
  | { kind: 'exam'; examId: string; revision: number }

/**
 * A learner's mistake on a question is open while their latest graded answer to it, in any attempt, is wrong; a later
 * right answer closes it. A Mistake board's notes name where each is from with a label of at most `sourceLabelChars`.
 */
export const mistakeLimits = { sourceLabelChars: 80 } as const

/** How long the receipt of an attempt command answers a retry with the same mutation ID; a later retry is a new command. */
export const attemptReceiptLimits = { keptMs: 7 * dayMs } as const

/** The draw sizes a page offers; a draw larger than the set takes all of it. */
export const practiceDrawSizes = [10, 25, 50, 100] as const

/** A question image, a stored image (at most `wholeUploadBytes`): `descriptionChars` caps its text description. */
export const questionImageLimits = { descriptionChars: 2000 } as const

/**
 * A mock exam staff define on a collection: `minutes` to answer, the score in percent that passes, and the questions drawn
 * at random from each section's practice set, `examLimits.questions` in all at most. `examLimits.minutes`, a year, only
 * keeps a deadline a date.
 */
export const examLimits = { title: 150, questions: 1000, minutes: 366 * 24 * 60, passPercent: 100 } as const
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
export interface ExamDraft extends ExamInput, Authoring {
  id: string
  collectionId: string
  revision: number
  publishedRevision: number | null
  /** What an attempt would ask now: a section whose set is not released yet asks nothing. */
  questionCount: number
}
/** An exam as its collection lists it. */
export type ExamSummary = Omit<ExamDraft, 'sections'>

/**
 * A published exam as Exams offers it (`GET …/practice/exams`), at its published revision. `questionCount` is what an
 * attempt asks now: each section's count, or all of its set when the set has fewer. `latestAttempt` is the learner's
 * newest attempt at it.
 */
export interface LearnerExam {
  id: string
  revision: number
  title: string
  collection: { id: string; title: string }
  minutes: number
  passPercent: number
  questionCount: number
  requiresAiGrading: boolean
  can: { take: boolean }
  /** Set when the learner may know of the exam but not open it. */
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

/** Where an attempt's questions come from, as its learner sees it. */
export type AttemptSource =
  | { kind: 'set'; set: SetRelease; mode: PracticeMode }
  /** `lecture` is null once it no longer opens for the learner. */
  | { kind: 'checkpoint'; set: SetRelease; lecture: { id: string; title: string; learning: LearningPlace } | null }
  /** `learning` is null once it no longer opens for the learner. */
  | { kind: 'mistakes'; learning: LearningPlace | null }
  | { kind: 'exam'; exam: AttemptExam }

export interface AttemptSummary {
  id: string
  /** The title of the practice set, the learning or the exam when the attempt started. */
  title: string
  source: AttemptSource
  questionCount: number
  /** An exam attempt is completed once submitted or once its deadline passes. */
  status: 'in_progress' | 'completed'
  position: number
  answered: number
  /** Correct answers; 0 while an exam is in progress, which shows no verdicts. */
  correct: number
  updatedAt: number
  /** An attempt stays in its learner's history once its source no longer opens for them. */
  canOpen: boolean
}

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

/** Whether an attempt says how its answers went: practice at once, an exam once it is over. */
export const attemptShowsVerdicts = ({ source, status }: Pick<AttemptSummary, 'source' | 'status'>) => source.kind !== 'exam' || status === 'completed'

export type AttemptSlot = SavedQuestion | { state: 'unavailable'; position: number }

export type SavedAttempt = AttemptSummary & {
  revision: number
  currentQuestion: AttemptSlot | null
  /** The positions the learner has answered, for its question navigator. */
  answeredPositions: number[]
  /** Those of them answered wrongly; none while an exam is in progress, which shows no verdicts. */
  wrongPositions: number[]
  /** Whether the learner may answer the question they are at. */
  can: { answer: boolean }
}

/**
 * A page of a finished attempt's review (`GET …/practice/attempts/:id/review?cursor=`), in order: every answered question
 * of a practice attempt, every question of an exam, with its verdict. At most `pageLimits.reviewQuestions`, fewer once the
 * page holds `pageLimits.reviewBytes` of them (at least one).
 */
export type AttemptReviewPage = ItemPage<AttemptSlot>

/** An attempt moves to any question. Practice answers a question once, with its verdict; an exam replaces an answer until it is over. */
export type AttemptAction =
  | { type: 'answer'; questionId: string; response: ItemResponse }
  | { type: 'move'; position: number }
  | { type: 'finish' }

/** `PATCH …/practice/attempts/:id`. A repeated `mutationId` is the same command, and changes nothing twice. */
export interface AttemptCommand {
  expectedRevision: number
  mutationId: string
  action: AttemptAction
}
