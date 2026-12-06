import type { CanvasItem } from './learning-canvas'
import type { LectureDeck, LectureNarration } from './lecture-deck'
import type { QuestionImage, QuestionType } from './types'
import type { TutorReply } from './tutor-media'
import { dayMs, type CatalogVersion, type QuizResult } from './saas.ts'
import type { MaterialDocument, StudyMaterialSection } from './study-material'
import type { LectureRecording } from './lecture-recording'

/**
 * Learning bounds. A syllabus has two levels: modules, each holding lectures. `modules` and `lectures` cap one learning,
 * `owned` the learnings an account creates for itself, `boards` and `materials` what a learner adds to one learning, and
 * `checkpointAttempts` the learner's most recent checkpoint attempts a learning's overview lists.
 */
export const learningLimits = {
  title: 150, description: 4000, objectives: 2000, goal: 2000, references: 16, links: 12, questions: 50, guide: 4000, url: 2000,
  modules: 40, lectures: 240, owned: 20, boards: 50, materials: 24, checkpointAttempts: 100,
} as const

/** One section of a published study material, at the revision a learning or lecture cites. */
export interface MaterialReference {
  materialId: string
  revision: number
  sectionId: string
}

export interface LectureLink {
  title: string
  url: string
}

/** A cited section with its text, as a learner reads it. */
export interface LearningMaterial extends StudyMaterialSection {
  materialId: string
  revision: number
  title: string
  edition: string
  sourceUrl: string
  /** The material's original document, which a slides player shows at the section's page. */
  document: MaterialDocument | null
}

export interface LearningInput {
  title: string
  description: string
  /** The sections the whole learning draws on; chats about the learning or a learner's board use them. */
  references: MaterialReference[]
}

export interface LearningSummary {
  id: string
  collectionId: string
  collectionTitle: string
  title: string
  description: string
  /** Whether the signed-in account created this learning for itself. */
  owned: boolean
}

/** A module's editable details. Its place in the syllabus is the server's: a new module comes last (see `SyllabusOrder`). */
export interface ModuleInput {
  title: string
  description: string
}

export interface ModuleSummary {
  id: string
  learningId: string
  title: string
  /** Its place among the learning's modules, from 1. */
  position: number
  revision: number
}

/** A lecture's editable details. Its module and place are the server's: a new lecture comes last in its module. */
export interface LectureInput {
  title: string
  objectives: string
  references: MaterialReference[]
  links: LectureLink[]
  /** Questions of one release of the collection's practice sets that check the lecture; the lecture keeps that release. */
  practice: (CatalogVersion & { questionIds: string[] }) | null
}

/**
 * A lecture save: its details, and with `media` its recording's edited transcript. A save without `media` keeps the
 * recording; a recording comes only from an upload and goes only by removing it.
 */
export interface LectureSave extends LectureInput {
  media?: LectureRecording
}

export interface LectureSummary {
  id: string
  learningId: string
  moduleId: string
  title: string
  /** Its place among its module's lectures, from 1. */
  position: number
  revision: number
}

/** A learner's board inside a learning. */
export interface LearningBoardSummary {
  id: string
  title: string
  goal: string
  detailsRevision: number
}

/** A learner's board with the learning it belongs to. */
export interface LearningBoard extends LearningBoardSummary {
  learningId: string
  learningTitle: string
}

export interface LearnerMaterialSummary {
  id: string
  title: string
}

/** A learner material with its section text, read in the app. */
export interface LearnerMaterial {
  id: string
  title: string
  sections: { locator: string; text: string }[]
}

/** A practice attempt a lecture's checkpoint started. */
export interface LectureAttempt {
  id: string
  lectureId: string
  status: 'in_progress' | 'completed'
  answered: number
  correct: number
  questionCount: number
  updatedAt: number
  /** The learner's Mistake board made from this attempt, if they made one. */
  mistakeBoardId: string | null
}

/** What a learner sees of one learning: its syllabus and progress, and what they added to it. */
export interface LearningOverview extends LearningSummary {
  revision: number
  modules: (ModuleSummary & { description: string })[]
  /** Each lecture with the learner's progress: completion, and how many of its quizzes they answered correctly. */
  lectures: (LectureSummary & { completed: boolean; quizzes: number; quizzesCorrect: number })[]
  /** The sections the learning cites that the learner can read. */
  sections: LearningMaterial[]
  boards: LearningBoardSummary[]
  /** The learner's own materials in the learning. */
  materials: LearnerMaterialSummary[]
  /** The learner's checkpoint attempts in the learning, newest first: at most `learningLimits.checkpointAttempts`. */
  attempts: LectureAttempt[]
  /** Whether the account can open the learning's editor. */
  canEdit: boolean
}

export interface LearningLecture extends Omit<LectureInput, 'references' | 'practice'>, LectureSummary {
  media: LectureRecording | null
  /** The sections the lecture cites that the learner can read. */
  sections: LearningMaterial[]
  practice: (CatalogVersion & { title: string }) | null
  completed: boolean
  /** The published deck the lecture teaches from. */
  deck: LectureDeck
  /** The published deck's prepared narration; null when the site has no speech provider or none is prepared. */
  narration: LectureNarration | null
  /** The deck's quiz slides, each with the learner's latest graded answer. */
  quizzes: LectureQuiz[]
}

export interface LectureQuiz {
  /** The quiz slide of the deck. */
  slideId: string
  question: { id: string; type: QuestionType; stem: string; options: string[]; image?: QuestionImage }
  result: QuizResult | null
}

export interface TutorGuideDraft {
  instructions: string
  revision: number
  publishedRevision: number | null
}

export interface LearningDraft extends LearningInput {
  id: string
  collectionId: string
  owned: boolean
  revision: number
  publishedRevision: number | null
  /**
   * Whether the author may delete it now: an own learning at any time; a staff module or lecture while neither it nor any
   * lecture in it is published, and a staff learning while it is not published.
   */
  removable: boolean
}

/** A module in the editor's syllabus with its editable details, as every module write returns it. */
export interface AuthoredModule extends ModuleSummary, ModuleInput {
  publishedRevision: number | null
  removable: boolean
}

/** A lecture in the editor's syllabus. Every lecture write returns it with the lecture's recording (`AuthoredLectureMedia`). */
export interface AuthoredLecture extends LectureSummary, LectureInput {
  publishedRevision: number | null
  removable: boolean
}

export interface AuthoredLectureMedia extends AuthoredLecture {
  media: LectureRecording | null
}

/** What a lecture save returns: the lecture, and every module of its learning. */
export interface LectureChange {
  lecture: AuthoredLectureMedia
  modules: AuthoredModule[]
}

/**
 * `PUT /learning/authoring/learnings/:id/syllabus`: every module of the learning in order, each with every lecture that
 * is to sit in it in order, at the revisions the author read. The server numbers them, moves lectures between modules,
 * and answers with the whole syllabus (`SyllabusChange`); a list that leaves out or adds an item, or names a stale
 * revision, changes nothing.
 */
export interface SyllabusOrder {
  modules: { id: string; revision: number; lectures: { id: string; revision: number }[] }[]
}

export interface SyllabusChange {
  modules: AuthoredModule[]
  lectures: AuthoredLecture[]
}

export interface LectureDraft extends LectureInput, AuthoredLectureMedia {
  /** The author's items on the lecture canvas, around the deck. */
  items: CanvasItem[]
  /** The deck the lecture teaches from; a lecture is published only with one. */
  deck: LectureDeck | null
  /** The draft deck's narration prepared so far; null when none is (or the site has no speech provider). */
  narration: LectureNarration | null
}

/**
 * What a lecture's publication or withdrawal returns: its whole draft, with the narration publishing prepared, and every
 * module of its learning, whose `removable` it may change.
 */
export interface LectureStatusChange {
  lecture: LectureDraft
  modules: AuthoredModule[]
}

/**
 * `POST /learning/authoring/lectures/:id/narration`: the narration of the draft deck at `revision`, once the clips it
 * lacked are synthesized. Each clip is served at `/learning/authoring/lectures/:id/narration/:clip`.
 */
export interface PreparedNarration {
  revision: number
  narration: LectureNarration | null
}

/**
 * What the AI drafter made of a lecture's deck: the saved draft, and what the drafter named that the lecture may not use
 * and was left out (the source, question and recording labels the model supplied).
 */
export interface LectureDraftResult {
  lecture: LectureDraft
  unknown: string[]
}

/** A learning in its collection's list of learnings, for staff. */
export interface ManagedLearning {
  id: string
  title: string
  revision: number
  publishedRevision: number | null
}

/**
 * Everything the editor of one learning needs. Materials and practice sets are those of the learning's own collection,
 * the pool its lectures draw on; the practice sets are their latest releases.
 */
export interface LearningWorkspace {
  learning: LearningDraft
  modules: AuthoredModule[]
  lectures: AuthoredLecture[]
  materials: { id: string; revision: number; title: string; edition: string; document: MaterialDocument | null; sections: Omit<StudyMaterialSection, 'text'>[] }[]
  banks: (CatalogVersion & { title: string })[]
  guide: TutorGuideDraft | null
  /**
   * What the author may do: edit drafts; ask the AI to plan and draft; publish and withdraw (staff with publishing rights;
   * a learner's own learning is live as saved); prepare lecture narration with the site's speech provider (staff editors,
   * or the owner with read-aloud granted); and preview the guide with the tutor.
   */
  can: { edit: boolean; plan: boolean; publish: boolean; narrate: boolean; previewGuide: boolean }
}

/**
 * Bounds of an AI syllabus plan: its modules, the lectures in each, and the gaps it names. A planned lecture is saved
 * without a deck, which the drafter writes within `lectureDraftLimits`. The planner reads at most `materialChars` of the collection's material text, `sectionChars` of any
 * one section (at least `minSectionChars` when many share the budget) and `questions` question stems of `stemChars`, and
 * answers within `outputTokens`. A saved plan's request is kept for `replayMs`, while a retry of it returns the same plan.
 */
export const learningPlanLimits = {
  modules: 8, lectures: 8, gaps: 8, gapChars: 400, instructionsChars: 2000,
  materialChars: 24_000, sectionChars: 1500, minSectionChars: 200, questions: 200, stemChars: 240, outputTokens: 12_000,
  replayMs: dayMs,
} as const

/**
 * Bounds of the AI lecture drafter, whose deck follows `deckLimits`: the author's instructions, the material and question
 * bank text it reads (at least `minPassageChars` of each section), its answer's tokens, and how many illustrations it may
 * have the site's image provider draw for one deck.
 */
export const lectureDraftLimits = {
  instructionsChars: 2000, passageChars: 16_000, minPassageChars: 300, questions: 80, stemChars: 240, outputTokens: 24_000,
  illustrations: 3, illustrationPromptChars: 600,
} as const

/** A staff test of a draft tutor guide answers within `outputTokens`. */
export const guidePreviewLimits = { outputTokens: 1000 } as const

/**
 * What the author asks the planner for. `requestId`, a new id per request that a retry reuses, makes a plan save at most
 * once: a retry of a saved plan returns the same syllabus and gaps.
 */
export interface LearningPlanRequest {
  instructions: string
  requestId: string
}

/**
 * `recent` is how many of the learner's latest chats the Learning home lists; `sessions` caps the chats one account keeps
 * across all its learnings.
 */
export const learningSessionLimits = { title: 80, goal: 2000, listPage: 24, transcriptPage: 20, recent: 3, sessions: 500 } as const

/** A new session needs no details: it is titled from its first question. A lecture or one of the learner's boards can anchor it. */
export interface LearningSessionInput {
  goal: string
  lectureId?: string
  boardId?: string
}

export interface LearningSessionSummary {
  id: string
  learningId: string
  /** Empty until the first question is recorded. */
  title: string
  goal: string
  lectureId: string | null
  boardId: string | null
  updatedAt: number
}

export interface LearningSessionSources {
  citedSections: string[]
  ownMaterials: string[]
}

export interface LearningSessionSource {
  key: string
  title: string
  locator?: string
  ownMaterial?: true
}

export interface LearningSessionTurn {
  index: number
  question: string
  reply: TutorReply | null
  objects: CanvasItem[]
}

export interface LearningSessionPage {
  session: LearningSessionSummary
  turns: LearningSessionTurn[]
  before?: number
  sources: LearningSessionSource[]
  selection: LearningSessionSources
  contextAvailable: boolean
}

/** A recorded study question. The first question of a new chat creates the chat, and the reply carries its page. */
export interface LearningSessionTurnResult {
  turn: LearningSessionTurn
  page?: LearningSessionPage
}

export interface LearningSessionList {
  sessions: LearningSessionSummary[]
  nextCursor: string | null
}

/** A titled session from any of the learner's learnings, with the names the learner recognises it by. */
export interface RecentLearningSession extends LearningSessionSummary {
  learningTitle: string
  /** The lecture or board the session is about, when it has one. */
  anchorTitle: string | null
}

export interface LearningHome {
  learnings: LearningSummary[]
  recentSessions: RecentLearningSession[]
  /** Collections the account can create a learning of its own from; empty without `learning.create`. */
  collections: { id: string; title: string }[]
}

/** Records in one page of the learning data export. */
export const learningExportLimits = { page: 8 } as const

/**
 * One exported record. Pages list the records of each kind in turn, in the order of this union. Learnings the account
 * created are exported whole, as their drafts with their tutor guide; of staff learnings, only what the learner added.
 */
export type LearningExportRecord =
  | { kind: 'learning'; id: string; collectionId: string; title: string; description: string; references: MaterialReference[]; guide: string | null }
  | { kind: 'module'; id: string; learningId: string; title: string; position: number; description: string }
  | ({ kind: 'lecture'; id: string; learningId: string; moduleId: string; position: number; items: CanvasItem[]; deck: LectureDeck | null } & LectureInput)
  | { kind: 'material'; id: string; learningId: string; title: string; sections: { id: string; locator: string; text: string }[] }
  | { kind: 'board'; id: string; learningId: string; title: string; goal: string; items: CanvasItem[] }
  | { kind: 'lecture_board'; lectureId: string; items: CanvasItem[] }
  /** Tutor notes and drawings the learner kept on a lecture or one of their boards, as last edited. */
  | { kind: 'tutor_canvas'; id: string; canvas: 'lecture' | 'board'; canvasId: string; notes: CanvasItem[] | null; drawing: CanvasItem[] | null }
  | { kind: 'progress'; lectureId: string; revision: number; completed: boolean }
  /** The learner's latest graded answer to a quiz slide on a lecture. */
  | { kind: 'quiz_answer'; lectureId: string; slideId: string; questionId: string; selected: string; correct: boolean; aiFeedback: string | null; answeredAt: number }
  | { kind: 'session'; id: string; learningId: string; title: string; goal: string; updatedAt: number }
  | { kind: 'session_question'; sessionId: string; index: number; question: string }

export interface LearningExportPage {
  accountId: string
  records: LearningExportRecord[]
  nextCursor: string | null
}
