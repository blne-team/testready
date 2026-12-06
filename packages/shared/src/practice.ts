import { dayMs, storedFileLimits } from './saas.ts'

/**
 * How a practice attempt picks and orders its questions: the whole set in set order, a random draw from it, or the
 * questions the learner's latest answer in the set got wrong, in set order.
 */
export const practiceModes = ['sequential', 'random', 'mistakes'] as const
export type PracticeMode = typeof practiceModes[number]

/** How long the receipt of an attempt command answers a retry with the same mutation ID; a later retry is a new command. */
export const attemptReceiptLimits = { keptMs: 7 * dayMs } as const

/** How many questions a random draw may take; a draw larger than the set takes all of it, shuffled. */
export const practiceDrawSizes = [10, 25, 50, 100] as const

/**
 * A question image: `bytes` caps one upload, `descriptionChars` its text description. An upload not yet named by a saved
 * draft is kept for `claimMs`, so the importer can store images before it saves the set that uses them. Browsers keep an
 * image for `browserCacheSeconds`, since its bytes never change once a draft names it.
 */
export const questionImageLimits = {
  bytes: storedFileLimits.imageBytes, descriptionChars: 600, claimMs: storedFileLimits.imageClaimMs, browserCacheSeconds: storedFileLimits.cacheSeconds,
} as const

/**
 * A mock exam staff define on a collection: `minutes` to answer, the score in percent that passes, and the questions drawn
 * at random from each section's practice set. Exams take `examLimits.sections` sets and `examLimits.questions` questions at
 * most; a learner has `examLimits.minutes` at most.
 */
export const examLimits = { title: 150, sections: 20, questions: 300, minutes: 600, passPercent: 100 } as const
/** The time and pass mark a new exam starts from, within `examLimits`. */
export const examDefaults = { minutes: 60, passPercent: 70 } as const

/** One section of an exam: `count` questions drawn from the latest release of the collection's practice set `slug`. */
export interface ExamSection {
  slug: string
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

/** A practice set of the collection an exam can draw from: its latest release and how many questions it has. */
export interface ExamSetChoice {
  slug: string
  title: string
  questionCount: number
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
