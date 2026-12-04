import type { Locale } from './locales'
import type { CanvasItem } from './learning-canvas'
import type { TutorReply } from './tutor-media'
import type { CatalogVersion } from './saas'
import type { StudyMaterialSection } from './study-material'
import type { LessonMedia } from './lesson-media'

export const lessonLimits = {
  title: 150, objectives: 2000, body: 12000, references: 16, links: 12, questions: 50, guide: 4000, url: 2000,
  /** Highest order number of a learning space or lesson in its outline. */
  position: 9999,
} as const

export interface LessonReference {
  materialId: string
  revision: number
  sectionId: string
}

export interface LessonLink {
  title: string
  url: string
}

export interface LearningSpaceInput {
  title: string
  locale: Locale
  position: number
  description: string
  references: LessonReference[]
}

export interface LearningSpaceSummary {
  id: string
  collectionId: string
  parentId: string | null
  title: string
  locale: Locale
  position: number
  revision: number
}

export interface LearningSpaceDraft extends LearningSpaceSummary, LearningSpaceInput {
  publishedRevision: number | null
}

export interface LearningSpace extends LearningSpaceSummary {
  collectionTitle: string
  description: string
  materials: LessonMaterial[]
}


export interface LessonInput {
  title: string
  locale: Locale
  position: number
  objectives: string
  body: string
  references: LessonReference[]
  links: LessonLink[]
  media: LessonMedia | null
  practice: (CatalogVersion & { questionIds: string[] }) | null
}

export interface LessonSummary {
  id: string
  spaceId: string
  collectionId: string
  title: string
  locale: Locale
  position: number
  revision: number
}

export interface LessonDraft extends LessonInput, LessonSummary {
  publishedRevision: number | null
}

export interface LessonMaterial extends StudyMaterialSection {
  materialId: string
  revision: number
  title: string
  locale: Locale
  edition: string
  sourceUrl: string
}

export interface LearningLesson extends Omit<LessonInput, 'references' | 'practice'>, LessonSummary {
  collectionTitle: string
  materials: LessonMaterial[]
  practice: (CatalogVersion & { title: string }) | null
  completed: boolean
}

export interface LearningCollection {
  id: string
  title: string
  spaces: LearningSpaceSummary[]
  lessons: (LessonSummary & { completed: boolean })[]
}

export interface TutorGuideDraft {
  instructions: string
  revision: number
  publishedRevision: number | null
}

export interface LessonWorkspace {
  spaces: (LearningSpaceSummary & { publishedRevision: number | null })[]
  lessons: (LessonSummary & { publishedRevision: number | null })[]
  materials: { id: string; revision: number; title: string; locale: Locale; edition: string; sections: Omit<StudyMaterialSection, 'text'>[] }[]
  banks: (CatalogVersion & { title: string })[]
  guide: TutorGuideDraft | null
}

/**
 * `spaces` caps an account's notebooks and `canvases` the boards in one notebook. `uploadBytes` caps a file read in the
 * browser before its text becomes a notebook material.
 */
export const personalLearningLimits = { title: 150, goal: 2000, spaces: 50, canvases: 50, topics: 8, materials: 24, uploadBytes: 8 * 1024 * 1024 } as const

export interface PersonalSpaceSummary {
  id: string
  title: string
}

export interface PersonalCanvasSummary {
  id: string
  title: string
  goal: string
  detailsRevision: number
}

export interface PersonalSourceSummary {
  id: string
  title: string
  locators: string[]
}

/** A notebook material with its section text, read in the app. */
export interface PersonalSource {
  id: string
  title: string
  sections: { locator: string; text: string }[]
}

export interface PersonalSpace extends PersonalSpaceSummary {
  canvases: PersonalCanvasSummary[]
  sources: PersonalSourceSummary[]
  topicIds: string[]
  practice: (CatalogVersion & { title: string })[]
}

/**
 * `recent` is how many of the learner's latest chats the Learning home lists; `sessions` caps the chats one account keeps
 * across all its spaces.
 */
export const learningSessionLimits = { title: 80, goal: 2000, listPage: 24, transcriptPage: 20, recent: 3, sessions: 500 } as const

/** A new session needs no details: it is titled from its first question. A lesson or canvas can anchor it. */
export interface LearningSessionInput {
  goal: string
  lessonId?: string
  canvasId?: string
}

export interface LearningSessionSummary {
  id: string
  /** The guided or personal space the session belongs to; a course's list includes its topics' sessions. */
  spaceId: string
  /** Empty until the first question is recorded. */
  title: string
  goal: string
  lessonId: string | null
  canvasId: string | null
  updatedAt: number
}

export interface LearningSessionSources {
  curatedSources: string[]
  privateSources: string[]
}

export interface LearningSessionSource {
  key: string
  title: string
  locator?: string
  private?: true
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
  next?: string
}

/** A titled session from any of the learner's spaces, with the names the learner recognises it by. */
export interface RecentLearningSession extends LearningSessionSummary {
  kind: 'guided' | 'personal'
  spaceTitle: string
  /** The lesson or board the session is about, when it has one. */
  anchorTitle: string | null
}

export interface LearningHome {
  collections: LearningCollection[]
  personalSpaces: PersonalSpaceSummary[]
  recentSessions: RecentLearningSession[]
}

/** Records in one page of the learning data export. */
export const learningExportLimits = { page: 8 } as const

/** One exported record. Pages list the records of each kind in turn, in the order of this union. */
export type LearningExportRecord =
  | { kind: 'space'; id: string; title: string }
  | { kind: 'topic'; spaceId: string; topicId: string }
  | { kind: 'source'; id: string; spaceId: string; title: string; sections: { id: string; locator: string; text: string }[] }
  | { kind: 'canvas'; id: string; spaceId: string; title: string; goal: string; items: CanvasItem[] }
  | { kind: 'lesson_canvas'; lessonId: string; items: CanvasItem[] }
  /** Tutor notes and drawings the learner kept on a lesson canvas or a personal board, as last edited. */
  | { kind: 'tutor_canvas'; id: string; canvas: 'lesson' | 'personal'; canvasId: string; notes: CanvasItem[] | null; drawing: CanvasItem[] | null }
  | { kind: 'progress'; lessonId: string; revision: number; completed: boolean }
  | { kind: 'session'; id: string; spaceId: string; title: string; goal: string; updatedAt: number }
  | { kind: 'session_question'; sessionId: string; index: number; question: string }

export interface LearningExportPage {
  accountId: string
  records: LearningExportRecord[]
  nextCursor: string | null
}
