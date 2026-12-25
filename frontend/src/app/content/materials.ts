import {
  materialAccept, materialFileLimits, materialFormatOf, materialLimits, materialTranscriptLimits, newId, speechClipFormat, transcribedView, type DocumentRef,
  type LearnerMaterial, type Material, type MaterialFile, type MaterialPartUpload, type MaterialRead, type MaterialSection,
  type MaterialTranscript, type UploadedPart,
} from '@testready/shared'
import type { useI18nStore } from '@/i18n/store'
import { readSections, type DocumentReading } from '@/ui/documents/documentText'
import { about } from '../requests/data'
import { orgFile, orgRead, orgUrl, useOrganization } from '../access/organization'

/**
 * Materials of both scopes as every page reads them and stores their originals (design/learning.md §8): one route reads a material at a
 * revision a page of sections at a time and one serves its original, for whoever may read that revision (its staff, its
 * readers, or the learner who added it); an original is stored in one request or in parts, and an audio or video
 * original is transcribed in rounds of speech clips.
 */

const teaching = about('teaching')
const revisionPath = ({ materialId, revision }: DocumentRef) => `/materials/${encodeURIComponent(materialId)}/revisions/${revision}`

/** A material's original at a revision: its draft's for staff, its publication's for readers, a learner's own for them. */
export const materialFileUrl = (document: DocumentRef) => orgUrl(`${revisionPath(document)}/file`)

/** The published material of a course, whole, or that it is there and locked. */
export const publishedMaterial = (id: string) => about('library').one(`/materials/${encodeURIComponent(id)}/published`, async signal => {
  const { material: published } = await orgRead<{ material: LearnerMaterial }>(`/materials/${encodeURIComponent(id)}/published`, signal)
  return { published, material: published.locked ? undefined : await readMaterial({ materialId: published.id, revision: published.revision }, signal) }
})

/** A material at a revision, with all its sections, read a page at a time, and its original. */
export async function readMaterial(document: DocumentRef, signal: AbortSignal): Promise<Material> {
  const sections: MaterialSection[] = []
  let from: number | null = 0
  let material: MaterialRead['material'] | undefined
  while (from !== null) {
    const read: MaterialRead = await orgRead<MaterialRead>(`${revisionPath(document)}?from=${from}`, signal)
    material = read.material
    sections.push(...read.sections)
    from = read.next
  }
  return { ...material!, sections }
}

/** Why a file did not become a material's original. */
export type MaterialFileProblem = 'materialFormatUnsupported' | 'materialMediaUntranscribed' | 'fileLargerThan' | 'materialFileNameLong'
  | 'workspaceFileUnreadable' | 'materialTranscriptEmpty'

/** Whether the organization transcribes audio and video, which become materials only then. */
export const transcribesMedia = () => !!useOrganization().current?.media.includes('transcription')

/** What a file chooser offers as a material's original: documents, and audio and video while the site transcribes them. */
export const originalAccept = () => materialAccept(transcribesMedia())

/** The largest original the organization takes. */
export const originalMaxBytes = () => useOrganization().current!.uploadBytes

/** The message of a problem with a material's original, with the limit it names. */
export function materialProblemText(i18n: ReturnType<typeof useI18nStore>, problem: MaterialFileProblem) {
  switch (problem) {
    case 'fileLargerThan': return i18n.t('fileLargerThan', { size: i18n.formatFileSize(originalMaxBytes()) })
    case 'materialFileNameLong': return i18n.t('materialFileNameLong', materialLimits.fileName)
    default: return i18n.t(problem)
  }
}

/** Why `file` cannot be a material's original, checked before anything is sent; undefined when it may be. */
function originalProblem(file: File): MaterialFileProblem | undefined {
  const format = materialFormatOf(file.name)
  if (!format) return 'materialFormatUnsupported'
  // The Worker refuses it too (`ai_unavailable`), but only once the upload has begun.
  if (transcribedView(format.view) && !transcribesMedia()) return 'materialMediaUntranscribed'
  if (file.size > originalMaxBytes()) return 'fileLargerThan'
  if (file.name.length > materialLimits.fileName) return 'materialFileNameLong'
}

/** How far bringing in an original has come: a document's pages read, or recognized in a scan; the bytes stored; the moment a transcript reaches. */
export type ImportProgress =
  | { stage: 'reading' | 'recognizing'; page?: number; pages?: number }
  | { stage: 'storing'; sent: number; bytes: number }
  | { stage: 'transcribing'; until?: number }

type OnProgress = (progress: ImportProgress) => void

/** How many times a part of an upload is sent before the upload is given up and aborted. */
const partAttempts = 2

/**
 * Stores `file` as a material's original under `key` in a scope (`uploads`, the scope's `…/material-files` path), with
 * its format's media type: in one request, with the SHA-256 of its bytes, which R2 checks, or past
 * `materialFileLimits.partBytes` in R2 multipart parts, which declare no hash, one request each, a failed part sent again, the upload aborted
 * when a part cannot be sent. Answers the stored file.
 */
async function storeOriginal(file: File, key: string, uploads: string, signal: AbortSignal, progress: OnProgress): Promise<MaterialFile> {
  const type = materialFormatOf(file.name)!.type
  const path = `${uploads}/${encodeURIComponent(key)}`
  progress({ stage: 'storing', sent: 0, bytes: file.size })
  if (file.size <= materialFileLimits.partBytes) {
    return (await orgFile<{ file: MaterialFile }>(`${path}?${new URLSearchParams({ name: file.name })}`, new Blob([file], { type }), signal)).file
  }
  const { parts: count } = await teaching.send<MaterialPartUpload>(`${path}/uploads`, signal, 'POST', { name: file.name, type, bytes: file.size })
  try {
    const parts: UploadedPart[] = []
    for (let number = 1; number <= count; number++) {
      const part = file.slice((number - 1) * materialFileLimits.partBytes, number * materialFileLimits.partBytes, 'application/octet-stream')
      for (let attempt = 1; ; attempt++) {
        try {
          parts.push(await teaching.send<UploadedPart>(`${path}/uploads/parts/${number}`, signal, 'PUT', part))
          break
        } catch (error) {
          if (attempt >= partAttempts || signal.aborted) throw error
        }
      }
      progress({ stage: 'storing', sent: Math.min(number * materialFileLimits.partBytes, file.size), bytes: file.size })
    }
    return (await teaching.send<{ file: MaterialFile }>(`${path}/uploads/complete`, signal, 'POST', { parts })).file
  } catch (error) {
    await teaching.send(`${path}/uploads`, new AbortController().signal, 'DELETE').catch(() => undefined)
    throw error
  }
}

/**
 * Transcribes the stored audio or video original `key` from `file`, decoded here as it is read: its clips go to the
 * Worker `materialTranscriptLimits.roundSegments` at a time, each round's sections handed to `round` as they come.
 */
async function transcribeOriginal(file: File, key: string, uploads: string, signal: AbortSignal, round: (sections: MaterialSection[]) => void) {
  const { speechSegments } = await import('@/ui/audio/speech')
  const path = `${uploads}/${encodeURIComponent(key)}/transcript`
  let form = new FormData()
  let clips = 0
  const send = async () => {
    if (!clips) return
    const { sections } = await teaching.send<MaterialTranscript>(path, signal, 'POST', form)
    form = new FormData()
    clips = 0
    round(sections)
  }
  const segments = speechSegments(file)
  for (;;) {
    // What the decoder throws means the file has no speech the browser reads; what a round throws is the request's.
    const next = await segments.next().catch(() => { throw new UnreadableSpeech() })
    if (next.done) break
    form.append('clip', next.value.clip, `clip.${speechClipFormat.extension}`)
    form.append('start', String(next.value.start))
    if (++clips === materialTranscriptLimits.roundSegments) await send()
  }
  await send()
}

/** An audio or video file whose sound the browser cannot decode. */
class UnreadableSpeech extends Error {}

/**
 * Stores `file` as a material's original under `key` in a scope (`uploads`) and reads its sections: a document's here, by
 * its structure, before anything is sent; an audio or video file's by transcription after it is stored, round by round.
 * Answers the stored file and every section, or the problem to show.
 */
export async function importOriginal(file: File, key: string, uploads: string, reading: DocumentReading, signal: AbortSignal, progress: OnProgress):
  Promise<{ file: MaterialFile; sections: MaterialSection[] } | { problem: MaterialFileProblem }> {
  const problem = originalProblem(file)
  if (problem) return { problem }
  if (!transcribedView(materialFormatOf(file.name)!.view)) {
    progress({ stage: 'reading' })
    const read = await readSections(file, {
      ...reading, onPage: (page, pages, recognized) => progress({ stage: recognized ? 'recognizing' : 'reading', page, pages }),
    }, signal).catch(() => [])
    if (!read.length) return { problem: 'workspaceFileUnreadable' }
    const sections = read.map(section => ({ id: newId(), ...section }))
    const stored = await storeOriginal(file, key, uploads, signal, progress)
    return { file: stored, sections }
  }
  const stored = await storeOriginal(file, key, uploads, signal, progress)
  const sections: MaterialSection[] = []
  progress({ stage: 'transcribing' })
  try {
    await transcribeOriginal(file, key, uploads, signal, transcript => {
      sections.push(...transcript)
      const until = transcript.at(-1)?.start
      if (until !== undefined) progress({ stage: 'transcribing', until })
    })
  } catch (error) {
    if (error instanceof UnreadableSpeech && !signal.aborted) return { problem: 'workspaceFileUnreadable' }
    throw error
  }
  return sections.length ? { file: stored, sections } : { problem: 'materialTranscriptEmpty' }
}
