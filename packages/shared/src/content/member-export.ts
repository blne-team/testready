import type { AssistantPlace } from '../assistant/assistant.ts'
import type { ItemResponse } from '../questions/item.ts'
import type { LectureFeedbackInput, LectureInput } from './learning.ts'
import type { LessonHeader, LessonPage } from '../lesson/lesson.ts'
import type { AttemptKind, AttemptSummary, PracticeMode, SetRelease } from '../questions/practice.ts'
import type { MaterialFile, MaterialReference, MaterialTextFormat } from './material.ts'

/**
 * One record of a member's own data (`GET …/export`). Pages list the records of each kind in turn, in the order of this
 * union. Learnings of their own are exported whole, as their drafts with their teaching guide; of a course's learnings,
 * only what the member did there. Every conversation with the assistant is exported with its turns.
 */
export type MemberExportRecord =
  | { kind: 'learning'; id: string; collectionId: string; title: string; description: string; references: MaterialReference[]; guide: string | null }
  | { kind: 'module'; id: string; learningId: string; title: string; position: number; description: string }
  /** A lecture's draft, with its lesson's header (null until it has a lesson), whose pages follow as `lessonPage` records. */
  | ({ kind: 'lecture'; id: string; learningId: string; moduleId: string; position: number; lesson: LessonHeader | null } & LectureInput)
  /** A page of a lecture's draft lesson, at its place in the lesson (`position`, from 0). */
  | { kind: 'lessonPage'; lectureId: string; position: number; page: LessonPage }
  | { kind: 'material'; id: string; learningId: string; title: string; file: MaterialFile | null }
  /** A section of the member's own material, at its place in the material (`position`, from 0). */
  | { kind: 'materialSection'; materialId: string; position: number; section: { id: string; locator: string; text: string; format: MaterialTextFormat; page: number | null; start: number | null } }
  /** Where the member is in the lecture's lesson at published revision `revision`, and whether they completed it. */
  | { kind: 'progress'; lectureId: string; revision: number; completed: boolean; step: number }
  /** An attempt, with what it asks from: a release of a practice set, a learning's mistakes, an exam, or a lecture's lesson at one published revision. */
  | ({ kind: 'attempt'; id: string; source: AttemptKind; mode: PracticeMode | null; set: SetRelease | null; learningId: string | null; examId: string | null;
    lesson: { lectureId: string; revision: number } | null; title: string; questionCount: number | null } & Pick<AttemptSummary, 'status' | 'position' | 'updatedAt'>)
  /** An answer to an item of an attempt, at its place there. `correct` is null while an exam is in progress. */
  | { kind: 'answer'; attemptId: string; position: number; questionId: string; set: SetRelease | null;
    lesson: { lectureId: string; revision: number } | null; response: ItemResponse; correct: boolean | null; answeredAt: number }
  | { kind: 'conversation'; id: string; title: string; updatedAt: number }
  /** A question to the assistant with the id of the picture shown with it, and its reply while what that rests on still opens. */
  | { kind: 'turn'; conversationId: string; index: number; place: AssistantPlace; question: string; about: string | null; picture: string | null; reply: string | null }
  /** Feedback the member sent on a lecture, and where in its lesson they were. */
  | { kind: 'lectureFeedback'; id: string; lectureId: string; createdAt: number; feedback: LectureFeedbackInput }

export interface MemberExportPage { records: MemberExportRecord[]; nextCursor: string | null }
