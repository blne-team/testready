import type { AccountExportPage } from './accounts.ts'
import type { BoardItem } from './board.ts'
import type { ItemResponse } from './item.ts'
import type { LectureFeedbackInput, LectureInput } from './learning.ts'
import type { LessonHeader, LessonPage } from './lesson.ts'
import type { AttemptMode, AttemptSummary, CatalogVersion } from './practice.ts'
import type { MaterialFile, MaterialReference, MaterialTextFormat } from './material.ts'
import type { TutorPlace, TutorReply } from './tutor.ts'

/**
 * One record of the account's data export (`GET /account/export`). Pages list the records of each kind in turn, in the
 * order of this union. Learnings the account created are exported whole, as their drafts with their tutor guide; of staff
 * learnings, only what the learner added. Every tutor conversation of every kind is exported with its turns.
 */
export type AccountExportRecord =
  | { kind: 'learning'; id: string; collectionId: string; title: string; description: string; references: MaterialReference[]; guide: string | null }
  | { kind: 'module'; id: string; learningId: string; title: string; position: number; description: string }
  /** A lecture's draft, with its lesson's header (null until it has a lesson), whose pages follow as `lessonPage` records. */
  | ({ kind: 'lecture'; id: string; learningId: string; moduleId: string; position: number; lesson: LessonHeader | null } & LectureInput)
  /** A page of a lecture's draft lesson, at its place in the lesson (`position`, from 0). */
  | { kind: 'lessonPage'; lectureId: string; position: number; page: LessonPage }
  | { kind: 'material'; id: string; learningId: string; title: string; file: MaterialFile | null }
  /** A section of the learner's own material, at its place in the material (`position`, from 0). */
  | { kind: 'materialSection'; materialId: string; position: number; section: { id: string; locator: string; text: string; format: MaterialTextFormat; page: number | null; start: number | null } }
  /** A board of the learner's own (`title`, no `lectureId`) or their board on a lecture. */
  | { kind: 'board'; id: string; learningId: string; lectureId: string | null; title: string | null; goal: string }
  /** An item of a board as the board shows it, in board order: the learner's own and the tutor items they kept. */
  | { kind: 'boardItem'; boardId: string; item: BoardItem }
  /** Where the learner is in the lecture's lesson at published revision `revision`, and whether they completed it. */
  | { kind: 'progress'; lectureId: string; revision: number; completed: boolean; step: number }
  /**
   * An attempt, with what it asks from: a practice set release, a learning's mistakes, an exam, or a lecture's lesson at
   * one published revision (`lesson`, whose answers are the learner's answers to its question stops).
   */
  | ({ kind: 'attempt'; id: string; mode: AttemptMode; set: CatalogVersion | null; learningId: string | null; examId: string | null;
    lesson: { lectureId: string; revision: number } | null; revision: number
    /** The practice set's, the learning's, the exam's or the published lecture's title; null once that lecture is not published. */
    title: string | null }
    & Pick<AttemptSummary, 'questionCount' | 'status' | 'position' | 'updatedAt'>)
  /**
   * A graded answer to an item of an attempt, at its place in the attempt (`position`): a practice set's question at a
   * release (`set`), or a question stop of a lecture's lesson at a published revision (`lesson`). `correct` is null while
   * an exam is in progress.
   */
  | { kind: 'answer'; attemptId: string; position: number; questionId: string; set: CatalogVersion | null;
    lesson: { lectureId: string; revision: number } | null; response: ItemResponse; correct: boolean | null; answeredAt: number }
  /** A tutor conversation of any kind, with what it is about. */
  | { kind: 'conversation'; id: string; place: TutorPlace; title: string; updatedAt: number }
  /**
   * A turn of a conversation: the learner's question (null for a request made on their behalf), the messages they steered
   * the run with when they save their tutor conversations, and the reply while what it rests on is still in their reach.
   */
  | { kind: 'turn'; conversationId: string; index: number; question: string | null; steers: string[]; reply: TutorReply | null }
  /** Feedback the learner sent on a lecture, and where in its lesson they were. */
  | { kind: 'lectureFeedback'; id: string; lectureId: string; createdAt: number; feedback: LectureFeedbackInput }

export type AccountDataExportPage = AccountExportPage<AccountExportRecord>
