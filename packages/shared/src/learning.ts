import type { Locale } from './locales'
import type { CanvasItem } from './learning-canvas'
import type { TutorReply } from './tutor-media'
import type { CatalogVersion } from './saas'
import type { StudyMaterialSection } from './study-material'

export const lessonLimits = {
  title: 150, objectives: 2000, body: 12000, references: 16, links: 12, questions: 50, guide: 4000, url: 2000,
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
  notes: LearningNotes | null
}

export interface LearningNotes {
  body: string
  revision: number
}

export const learningStudyModes = ['ask', 'concepts', 'guide', 'selfCheck'] as const
export type LearningStudyMode = typeof learningStudyModes[number]

export interface LessonInput {
  title: string
  locale: Locale
  position: number
  objectives: string
  body: string
  references: LessonReference[]
  links: LessonLink[]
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

export const personalLearningLimits = { title: 150, goal: 2000, topics: 8, materials: 24, transcriptPage: 20 } as const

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

export interface PersonalSpace extends PersonalSpaceSummary {
  canvases: PersonalCanvasSummary[]
  sources: PersonalSourceSummary[]
  topicIds: string[]
  practice: (CatalogVersion & { title: string })[]
}

export interface PersonalTutorTurn {
  index: number
  question: string
  reply: TutorReply | null
  objects: CanvasItem[]
}
export type LearningExportRecord =
  | { kind: 'space'; id: string; title: string }
  | { kind: 'source'; id: string; spaceId: string; title: string; sections: { id: string; locator: string; text: string }[] }
  | { kind: 'canvas'; id: string; spaceId: string; title: string; goal: string; items: import('./learning-canvas').CanvasItem[] }
  | { kind: 'lesson_canvas'; lessonId: string; items: import('./learning-canvas').CanvasItem[] }
  | { kind: 'space_note'; spaceId: string; body: string }
  | { kind: 'progress'; lessonId: string; revision: number; completed: boolean }

export interface LearningExportPage {
  accountId: string
  records: LearningExportRecord[]
  nextCursor: string | null
}
