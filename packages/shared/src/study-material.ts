import type { RecordingMoment } from './lecture-recording'
import { storedFileLimits } from './saas.ts'

/**
 * The largest file the browser reads to take its text: a document staff import as a material's text, a learner's own
 * material, or a source to generate questions from.
 */
export const documentReadBytes = 8 * 1024 * 1024

export const studyMaterialLimits = {
  text: 120_000,
  sections: 240,
  title: 150,
  edition: 100,
  locator: 120,
  url: 2000,
  banks: 30,
} as const

/**
 * A material's original document, such as a slide deck, kept beside its text: at most `bytes` and `pages` pages. An upload
 * no draft or publication names yet is kept for `claimMs`, so the editor can save the draft that uses it. A document never
 * changes once stored, so a browser may keep what it read for `browserCacheSeconds`, also after its reader loses access.
 */
export const materialDocumentLimits = {
  bytes: 24 * 1024 * 1024, pages: 400, claimMs: storedFileLimits.mediaClaimMs, browserCacheSeconds: storedFileLimits.cacheSeconds,
} as const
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

/**
 * How a tutor reply cites passages. While it writes, the tutor puts `[[source:N]]` after a claim from passage N, as its
 * prompt shows (`source`); the Worker checks the quotation before each marker (`sources`, N as the group) and records it
 * as `[N]` (`cited`, found again by `citations`) with the passage among the reply's `TutorCitation`s. Streamed text hides
 * the markers until the reply is recorded.
 */
export const tutorCitationMarks = {
  source: '[[source:N]]',
  sources: /\[\[source:(\d+)\]\]/gi,
  cited: (number: number) => `[${number}]`,
  citations: /\[\d+\]/g,
} as const
