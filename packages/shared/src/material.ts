import { z } from 'zod'
import type { Authoring } from './authored.ts'
import type { LockedContent } from './course.ts'
import { refusedAs, type HostedErrorCode } from './errors.ts'
import { uuidPattern } from './ids.ts'
import { packBatches } from './batches.ts'
import { mebibyte, minuteMs, textBodyBytes, withEnvelope } from './limits.ts'
import { speechClipBytes } from './speech-clip.ts'

/**
 * Materials (design/learning.md §8): documents and media with their original file and a structured text of sections. One
 * store holds every material, in one of two scopes: a collection's, which staff edit as a draft and publish by revision,
 * and a learner's own in a learning, private to them, which is added once and read as it was added (its one revision, 0).
 * A material's sections are rows of their revision, so a material holds whatever text its document has: a save writes its
 * details, then its sections in batches (`materialSectionLimits`), and the last batch completes the revision.
 */

/**
 * The largest file the browser reads to take its text when nothing keeps the file: a source to generate questions from.
 * A material's original is kept and may be as large as the organization's upload limit (`SiteLimitValues.uploadBytes`).
 */
export const documentReadBytes = 8 * mebibyte

/** The longest details of a material: its title, edition, a section's locator, its original's file name and source link. */
export const materialLimits = {
  title: 500,
  edition: 300,
  locator: 500,
  fileName: 500,
  url: 2000,
} as const

/**
 * A request that saves a material's sections carries at most `batchChars` characters of section text and at most
 * `batchSections` sections. Production runs on the Workers Free plan, which gives a request 10 ms of CPU: reading a full
 * batch and building its searchable passages and terms (`material-text.ts`) takes about 4 ms for Chinese on a new isolate,
 * the slowest text to split into words, and 3 ms or less for English or Markdown (measured in workerd,
 * `tests/cpu-budget.test.ts`), so a batch stays well inside it with its D1 calls (a handful of the 50 subrequests a
 * request may make). A section is at most one batch of text; the browser splits a longer one at paragraph ends into parts
 * that keep its locator. A document without
 * structure of its own (plain text, a sheet's rows, JSON or XML records) is read into sections of about `splitChars` (a
 * page or two), whole paragraphs, rows or records each, so a section is a passage a citation can point to.
 */
export const materialSectionLimits = { batchChars: 16_000, batchSections: 250, splitChars: 4_000 } as const
/** The largest body of a section batch: its text, with its sections' details and the request around them. */
export const materialBatchBodyBytes = textBodyBytes(materialSectionLimits.batchChars)
  + materialSectionLimits.batchSections * textBodyBytes(materialLimits.locator)

/**
 * A material's original file, at most the organization's upload limit (`SiteLimitValues.uploadBytes`). A file of at most
 * `partBytes` uploads in one request streamed to R2; a larger one in R2 multipart parts of `partBytes` (R2 takes parts of
 * 5 MiB or more, all but the last the same size), one request each, so a failed part is sent again on its own.
 * Completion sends all the part numbers and R2 tags together. A MiB holds 10,000 entries even with 64-character tags.
 */
export const materialFileLimits = { partBytes: 8 * mebibyte, maxParts: 10_000, completionBytes: mebibyte, etagChars: 1024 } as const

/**
 * An audio or video material is transcribed when the site has transcription. The browser decodes its sound as it reads
 * the file and cuts it into speech clips (`speech-clip.ts`) of at most `segmentMs`, each cut at the quietest `cutFrameMs`
 * within its last `cutWindowMs`, and sends them `roundSegments` to a request with the moment each starts; the Worker
 * transcribes `concurrency` of them at a time, and each becomes a section starting at its moment. A recording may run any
 * length. `roundSegments` keeps a round's provider requests (one per clip) and its D1 calls well inside the Free plan's 50
 * subrequests per request.
 */
export const materialTranscriptLimits = {
  segmentMs: minuteMs, cutWindowMs: 10_000, cutFrameMs: 100, concurrency: 4, roundSegments: 8,
} as const
/** The largest body of a transcription round: its clips, with the form around them. */
export const materialTranscriptBodyBytes = materialTranscriptLimits.roundSegments * withEnvelope(speechClipBytes(materialTranscriptLimits.segmentMs))

/**
 * How a material's original is shown, and what each view is: `paged`, a PDF page by page or a presentation slide by slide,
 * each section naming its page; `inBrowser`, a format a browser shows itself (any other is saved under its name); and
 * `transcribed`, audio and video, played from a section's moment, whose text is a transcript, so they are offered only
 * with transcription. Every other format shows its sections' text.
 */
const materialViews = {
  pdf: { paged: true, inBrowser: true, transcribed: false },
  slides: { paged: true, inBrowser: false, transcribed: false },
  text: { paged: false, inBrowser: false, transcribed: false },
  audio: { paged: false, inBrowser: true, transcribed: true },
  video: { paged: false, inBrowser: true, transcribed: true },
} as const satisfies Record<string, { paged: boolean; inBrowser: boolean; transcribed: boolean }>
export type MaterialView = keyof typeof materialViews
/** A paged view: a PDF, or a presentation. */
export type PagedView = { [V in MaterialView]: typeof materialViews[V]['paged'] extends true ? V : never }[MaterialView]

/** Whether originals shown this way are paged. */
export const pagedView = (view: MaterialView | undefined): view is PagedView => !!view && materialViews[view].paged
/** Whether a browser shows originals of this view itself. */
export const browserView = (view: MaterialView | undefined) => !!view && materialViews[view].inBrowser
/** Whether originals shown this way have a transcript for their text. */
export const transcribedView = (view: MaterialView | undefined) => !!view && materialViews[view].transcribed

/** A format's media type, how it is shown, and the signature its bytes start with, when it has one. */
type MaterialFormat = { type: string; view: MaterialView; signature?: (head: string) => boolean }
const zip = (head: string) => head.startsWith('PK\x03\x04')
const isoMedia = (head: string) => head.slice(4, 8) === 'ftyp'

/**
 * Every format a material's original may be, by file extension: its media type, how it is shown, and the signature its
 * bytes start with (read as a binary string of at least 12 characters), when the format has one. The browser reads each
 * into sections by its own structure: a PDF's pages, the headings of Markdown, HTML, Word, OpenDocument and EPUB, a
 * presentation's slides, a workbook's sheets, and an audio or video file's transcript.
 */
const materialFormats = {
  pdf: { type: 'application/pdf', view: 'pdf', signature: (head: string) => head.startsWith('%PDF-') },
  md: { type: 'text/markdown', view: 'text' },
  markdown: { type: 'text/markdown', view: 'text' },
  html: { type: 'text/html', view: 'text' },
  htm: { type: 'text/html', view: 'text' },
  txt: { type: 'text/plain', view: 'text' },
  csv: { type: 'text/csv', view: 'text' },
  json: { type: 'application/json', view: 'text' },
  xml: { type: 'application/xml', view: 'text' },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', view: 'text', signature: zip },
  odt: { type: 'application/vnd.oasis.opendocument.text', view: 'text', signature: zip },
  epub: { type: 'application/epub+zip', view: 'text', signature: zip },
  pptx: { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', view: 'slides', signature: zip },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', view: 'text', signature: zip },
  xlsm: { type: 'application/vnd.ms-excel.sheet.macroEnabled.12', view: 'text', signature: zip },
  ods: { type: 'application/vnd.oasis.opendocument.spreadsheet', view: 'text', signature: zip },
  xls: { type: 'application/vnd.ms-excel', view: 'text', signature: (head: string) => head.startsWith('\xd0\xcf\x11\xe0') },
  mp3: { type: 'audio/mpeg', view: 'audio', signature: (head: string) => head.startsWith('ID3') || /^\xff[\xe0-\xff]/.test(head) },
  m4a: { type: 'audio/mp4', view: 'audio', signature: isoMedia },
  wav: { type: 'audio/wav', view: 'audio', signature: (head: string) => head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE' },
  ogg: { type: 'audio/ogg', view: 'audio', signature: (head: string) => head.startsWith('OggS') },
  flac: { type: 'audio/flac', view: 'audio', signature: (head: string) => head.startsWith('fLaC') },
  mp4: { type: 'video/mp4', view: 'video', signature: isoMedia },
  mov: { type: 'video/quicktime', view: 'video', signature: isoMedia },
  webm: { type: 'video/webm', view: 'video', signature: (head: string) => head.startsWith('\x1a\x45\xdf\xa3') },
} as const satisfies Record<string, MaterialFormat>
export type MaterialExtension = keyof typeof materialFormats

/** The format of a file by its name's extension, if it is one a material may be. */
export function materialFormatOf(name: string): { extension: MaterialExtension; type: string; view: MaterialView } | undefined {
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (!Object.hasOwn(materialFormats, extension)) return undefined
  const { type, view } = materialFormats[extension as MaterialExtension]
  return { extension: extension as MaterialExtension, type, view }
}

/** How a stored original of media type `type` is shown, if it is a material format's. */
export const materialViewOf = (type: string) =>
  (Object.values(materialFormats) as MaterialFormat[]).find(format => format.type === type)?.view

/** Whether `head` (the first bytes, as a binary string of at least 12 characters) may start a file of media type `type`. */
export const materialSignatureFits = (type: string, head: string) =>
  (Object.values(materialFormats) as MaterialFormat[]).some(format => format.type === type && (!format.signature || format.signature(head)))

/** The `accept` value of a file chooser for materials: every format, with audio and video only when the site transcribes. */
export const materialAccept = (transcription: boolean) => Object.entries(materialFormats)
  .filter(([, format]) => transcription || !transcribedView(format.view)).map(([extension]) => `.${extension}`).join(',')
/** A file chooser's `accept` for the formats shown as `view`, such as a PDF. */
export const viewAccept = (view: MaterialView) => Object.entries(materialFormats)
  .filter(([, format]) => format.view === view).map(([extension]) => `.${extension}`).join(',')

/** A section as the browser reads it from a file, before it has an id. */
export type ReadSection = Omit<MaterialSection, 'id'>

/** A moment of a transcript as its locator shows it: `m:ss`, or `h:mm:ss` from an hour. */
export function clockText(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/**
 * One section of a published material revision (`sectionId`), in either scope: what a learning, a lecture or a lesson
 * object cites, what tutor evidence and citations name, and what a document viewer builds on. A learner's own material is
 * at revision 0.
 */
export const materialReference = z.strictObject({
  materialId: z.string().regex(uuidPattern), revision: z.number().int().min(0), sectionId: z.string().regex(uuidPattern),
})
export type MaterialReference = z.infer<typeof materialReference>

/** Whether `value` may be a material's source link: empty, or an HTTPS address without credentials. */
export function isSourceUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return true
  const url = URL.parse(trimmed)
  return !!url && url.protocol === 'https:' && !url.username && !url.password
}

/**
 * How a section's text reads, set by what made it: `markdown` for the importers of structured formats (Markdown, HTML,
 * Word, OpenDocument, EPUB, presentations and sheets), which write their tables as Markdown tables and their equations as
 * `$…$` and `$$…$$` LaTeX; `plain` for text as written (a PDF's text, plain text, JSON and XML records, a transcript and
 * pasted text), whose `*` and `1.` are its own.
 */
const materialTextFormats = ['plain', 'markdown'] as const
export type MaterialTextFormat = typeof materialTextFormats[number]

/**
 * One section of a material: its locator (a heading, page, slide, sheet or moment; possibly empty), text and the text's
 * `format`. A paged original's section names the `page` its text comes from (a PDF's page, a presentation's slide), and a
 * transcript's the moment it starts (`start`, in milliseconds).
 */
export interface MaterialSection {
  id: string
  locator: string
  text: string
  format: MaterialTextFormat
  page?: number
  start?: number
}

/** The media types of the formats whose originals are paged (`pagedView`). */
export const pagedMaterialTypes = (Object.values(materialFormats) as MaterialFormat[]).filter(format => pagedView(format.view)).map(format => format.type)

/**
 * The page a document viewer shows a material's section at, from 1: for a paged original the page or slide its text comes
 * from (the first, when it names none), or for any other format (and a material without an original) its number among the
 * material's sections. `sectionAt` is the reverse.
 */
export const viewerPage = (material: { file: MaterialFile | null }, section: Pick<MaterialSection, 'page'>, index: number) =>
  material.file && pagedView(materialViewOf(material.file.type)) ? section.page ?? 1 : index + 1

/** The section a document viewer shows at `page`: the first whose `viewerPage` it is. */
export const sectionAt = <S extends Pick<MaterialSection, 'page'>>(material: { file: MaterialFile | null; sections: S[] }, page: number) =>
  material.sections.find((section, index) => viewerPage(material, section, index) === page)

/** A material's original file, stored as uploaded: its name, media type (one of `materialFormats`) and size. */
export interface MaterialFile {
  id: string
  name: string
  type: string
  bytes: number
}

/**
 * A material's content at a revision. A collection material cites its edition and source and names the practice sets
 * whose questions it supports (`practiceSetIds`); a learner's own material has none of them.
 */
export interface MaterialContent {
  title: string
  edition: string
  sourceUrl: string
  practiceSetIds: string[]
  sections: MaterialSection[]
  file: MaterialFile | null
}

/** A material's content at a revision without its sections, which are read and written in batches. */
export type MaterialDetails = Omit<MaterialContent, 'sections'>

/** A material as its reader reads it, sections and all: `own` when it is the learner's own. */
export type Material = MaterialContent & { id: string; revision: number; own: boolean }

/**
 * What `GET …/materials/:id/revisions/:revision?from=` answers: the material's details, and its sections from
 * position `from` (0 when absent) up to a batch of text (`materialSectionLimits`); `next` is the position the next page
 * starts at, null on the last.
 */
export interface MaterialRead {
  material: Omit<Material, 'sections'>
  sections: MaterialSection[]
  next: number | null
}

/**
 * A published material of a course, as a learner finds it: `GET …/materials`, and `GET …/materials/:id/published` for one.
 * `view` is how its original is shown; null for one that is text alone.
 */
export interface LearnerMaterial {
  id: string
  revision: number
  title: string
  edition: string
  view: MaterialView | null
  collection: { id: string; title: string }
  /** Set when they may know of it and not open it. */
  locked: LockedContent | null
}

/**
 * A passage that answers a search of the study materials (`GET …/material-passages`), as an agent cites it: its text as it
 * is written, and the section it is from, at its `position` in the material.
 */
export interface MaterialPassage {
  material: Pick<LearnerMaterial, 'id' | 'revision' | 'title' | 'edition'>
  collection: LearnerMaterial['collection']
  section: { id: string; locator: string; position: number }
  text: string
  /** Whether learners can open it, or only those who prepare it. */
  opens: boolean
}

/**
 * A save of a material in progress: its details are saved first (`PUT …/materials/:id`, or `PUT
 * …/learnings/:id/materials/:materialId` for a learner's own), which answers the revision its sections go to and
 * the save that writes them; each batch then sends sections in order (`MaterialSectionBatch`), and the `last` completes
 * the revision. Until then readers read the revision before it, and a new save replaces one that was interrupted.
 */
export interface MaterialSave {
  revision: number
  save: string
}

/** A batch of a save's sections (`PUT …/sections`), from position `from`, at most a batch long (`materialSectionLimits`). */
export interface MaterialSectionBatch {
  save: string
  from: number
  sections: MaterialSection[]
  last: boolean
}

const id = z.string().regex(uuidPattern)
/** A trimmed string of at most `max` characters, refused past it with `code`. */
const limitedText = (max: number, code: HostedErrorCode) => z.string().trim().refine(value => value.length <= max, refusedAs(code))
const title = limitedText(materialLimits.title, 'material_title_too_long').refine(value => value.length > 0)

/**
 * The details that begin a save (`MaterialSave`): a learner's own material's title and original (`ownMaterialInput`,
 * `PUT …/learnings/:id/materials/:materialId`), or a collection material's draft (`materialDraftInput`, `PUT
 * …/materials/:id`: a new material in `collectionId` with `revision` null, or its draft saved at `revision`). The
 * original is named by the id it was uploaded under (`…/material-files/:key`), or none. A save of a draft's details alone
 * (`keepSections`) keeps its sections and completes at once, answering the material's summary.
 */
export const ownMaterialInput = z.strictObject({ title, file: id.nullable() })
export const materialDraftInput = z.strictObject({
  collectionId: id,
  revision: z.int().min(0).nullable(),
  title,
  edition: limitedText(materialLimits.edition, 'material_edition_too_long'),
  sourceUrl: z.string().trim().max(materialLimits.url).refine(isSourceUrl),
  practiceSetIds: z.array(id).refine(ids => new Set(ids).size === ids.length),
  file: id.nullable(),
  keepSections: z.boolean().optional(),
})

/** A section as a save writes it: at most a batch of text in its format, with its page or slide, or its moment in a transcript. */
const sectionInput = z.strictObject({
  id,
  locator: limitedText(materialLimits.locator, 'material_locator_too_long'),
  text: z.string().trim().min(1).refine(text => text.length <= materialSectionLimits.batchChars, refusedAs('material_section_too_long')),
  format: z.enum(materialTextFormats),
  page: z.int().min(1).optional(),
  start: z.int().min(0).optional(),
})

/** Whether `sections` fit one batch (`materialSectionLimits`). */
const fitsBatch = (sections: readonly Pick<MaterialSection, 'text'>[]) => sections.length <= materialSectionLimits.batchSections
  && sections.reduce((sum, { text }) => sum + text.length, 0) <= materialSectionLimits.batchChars

/**
 * `PUT …/sections`: a batch of a save's sections (`MaterialSectionBatch`), each with its own id, within one batch's limits.
 * Only the last may be empty, which ends a save of a material without text: a scan, or a recording nobody transcribed.
 */
export const materialSectionBatch = z.strictObject({
  save: id,
  from: z.int().min(0),
  sections: z.array(sectionInput).refine(fitsBatch, refusedAs('material_batch_too_large'))
    .refine(sections => new Set(sections.map(section => section.id)).size === sections.length),
  last: z.boolean(),
}).refine(({ sections, last }) => last || sections.length > 0)

/** `sections` in the batches a save sends them in, in order: as many as fit each batch (`materialSectionLimits`), or one empty batch for none. */
export const sectionBatches = <S extends Pick<MaterialSection, 'text'>>(sections: readonly S[]) => !sections.length ? [[]] : packBatches(sections, {
  envelopeBytes: 0, maxBytes: materialSectionLimits.batchChars, maxEntries: materialSectionLimits.batchSections,
  entryBytes: section => section.text.length,
})

/** A transcription round's answer (`POST …/material-files/:key/transcript`): a section for each clip with words. */
export interface MaterialTranscript {
  sections: MaterialSection[]
}

/**
 * An original's upload in R2 multipart parts (`POST …/material-files/:key/uploads`): the parts it takes, each of
 * `materialFileLimits.partBytes` but the last, sent as `PUT …/uploads/parts/:number` from 1.
 */
export interface MaterialPartUpload {
  parts: number
}

/** A part sent (`PUT …/uploads/parts/:number`): R2's tag for it, which the upload's completion names. */
export interface UploadedPart {
  partNumber: number
  etag: string
}

/** A collection's material as staff list it. */
export interface ManagedMaterial extends Authoring {
  id: string
  collectionId: string
  title: string
  revision: number
  publishedRevision: number | null
}

/**
 * A collection's material as its editor reads it: its draft's details; the sections are read in pages at its revision.
 * `practiceSets` titles those of `practiceSetIds` the editor may read.
 */
export type MaterialDraft = ManagedMaterial & MaterialDetails & { practiceSets: { id: string; title: string }[] }

/** A learner's own material in a learning, as its overview lists it: its one revision is 0. */
export interface OwnMaterial {
  id: string
  title: string
  file: MaterialFile | null
}

/**
 * The place a citation is opened from, which decides who may open it: a tutor conversation (Search, a reviewed question
 * of the learner's practice attempt, or a learning, about one of its lectures or not; a board's conversation cites as its
 * learning does), an object of a lecture's published lesson, or an item on one of the learner's boards.
 */
export type CitationPlace =
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string }
  | { kind: 'learning'; learningId: string; lectureId: string | null }
  | { kind: 'lesson'; learningId: string; lectureId: string }
  | { kind: 'board'; learningId: string; boardId: string }

/** A cited section and the place it is opened from (`POST /tools/citations`). */
export type CitationSource = MaterialReference & { place: CitationPlace }

/** A passage a tutor reply cites, shown as `[number]` in its text; `source` opens its section (`CitedSection`). */
export interface TutorCitation {
  number: number
  title: string
  edition: string
  locator: string
  source: CitationSource
}

/**
 * A cited section as the reader sees it, answered by `POST /tools/citations` for a `CitationSource`: its material's details
 * and the section's text in its format. A learner's own material (`own`) has no edition or source URL and is in no set language.
 */
export interface CitedSection {
  title: string
  edition: string
  locator: string
  text: string
  format: MaterialTextFormat
  sourceUrl: string
  own: boolean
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
