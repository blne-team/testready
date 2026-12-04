import type { LessonMediaMoment } from './lesson-media'

export const studyMaterialLimits = {
  text: 120_000,
  sections: 240,
  title: 150,
  edition: 100,
  locator: 120,
  url: 2000,
  banks: 30,
  /** Largest document the browser reads to import a material's text. */
  importBytes: 8 * 1024 * 1024,
} as const

export interface StudyMaterialSection {
  id: string
  locator: string
  text: string
}

export interface StudyMaterialInput {
  title: string
  locale: string
  edition: string
  sourceUrl: string
  bankSlugs: string[]
  sections: StudyMaterialSection[]
}

export interface StudyMaterialSummary {
  id: string
  collectionId: string
  title: string
  revision: number
  publishedRevision: number | null
}

export type StudyMaterialDraft = StudyMaterialSummary & StudyMaterialInput

export interface StudyMaterialBank {
  slug: string
  title: string
  collectionTitle: string
}

export interface TutorCitation {
  number: number
  title: string
  edition: string
  locator: string
  href: string
  media?: LessonMediaMoment
}
