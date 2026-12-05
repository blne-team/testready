import type { RecordingMoment } from './lecture-recording'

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

/**
 * A material's original document, such as a slide deck, kept beside its text: at most `bytes` and `pages` pages. An upload
 * no draft or publication names yet is kept for `claimMs`, so the editor can save the draft that uses it. A document never
 * changes once stored, so a browser may keep what it read for `browserCacheSeconds`, also after its reader loses access.
 */
export const materialDocumentLimits = { bytes: 24 * 1024 * 1024, pages: 400, claimMs: 24 * 60 * 60_000, browserCacheSeconds: 7 * 24 * 60 * 60 } as const
export const materialDocumentTypes = ['application/pdf'] as const

export interface StudyMaterialSection {
  id: string
  locator: string
  text: string
  /** The page of the material's document this section's text comes from, when it was imported from the document. */
  page?: number
}

/**
 * The original document of a material, stored as uploaded: lectures and boards show it in a slides player at a page, and
 * its page text is in the sections that name that page.
 */
export interface MaterialDocument {
  id: string
  contentType: typeof materialDocumentTypes[number]
  pages: number
  bytes: number
}

export interface StudyMaterialInput {
  title: string
  edition: string
  sourceUrl: string
  bankSlugs: string[]
  sections: StudyMaterialSection[]
  document: MaterialDocument | null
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
  media?: RecordingMoment
}
