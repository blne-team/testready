import {
  materialAccept, materialFileLimits, materialFormatOf, materialLimits, materialTranscriptLimits, newId, sectionBatches, speechClipFormat, transcribedView, type DocumentRef,
  type LearnerMaterial, type Material, type MaterialFile, type MaterialPartUpload, type MaterialRead, type MaterialSave, type MaterialSection,
  type MaterialTranscript, type UploadedPart,
} from '@testready/shared'
import type { useI18nStore } from '@/i18n/store'
import { readSections, type DocumentReading } from '@/ui/documentText'
import { hostedRequest, putStoredFile } from './http'
import { orgRequest, orgUrl, useOrganization } from './organization'

/**
 * Materials of both scopes as every page reads and writes them (design/learning.md §8): one route reads a material at a
 * revision a page of sections at a time and one serves its original, for whoever may read that revision (its staff, its
 * readers, or the learner who added it); an original is stored in one request or in parts, an audio or video original is
 * transcribed in rounds of speech clips, and a save sends a material's details, then its sections in batches.
 */

const revisionPath = ({ materialId, revision }: DocumentRef) => `/materials/${encodeURIComponent(materialId)}/revisions/${revision}`

/** A material's original at a revision: its draft's for staff, its publication's for readers, a learner's own for them. */
export const materialFileUrl = (document: DocumentRef) => orgUrl(`${revisionPath(document)}/file`)

/** The published material of a course, or that it is there and locked. */
export const readPublishedMaterial = (id: string, signal: AbortSignal) => orgRequest<{ material: LearnerMaterial }>(`/materials/${encodeURIComponent(id)}/published`, signal)

/** A material at a revision, with all its sections, read a page at a time, and its original. */
export async function readMaterial(document: DocumentRef, signal: AbortSignal): Promise<Material> {
  const sections: MaterialSection[] = []
  let from: number | null = 0
  let material: MaterialRead['material'] | undefined
  while (from !== null) {
    const read: MaterialRead = await orgRequest<MaterialRead>(`${revisionPath(document)}?from=${from}`, signal)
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

/** The characters of text in a material's sections. */
export const materialTextLength = (sections: readonly Pick<MaterialSection, 'text'>[]) =>
  sections.reduce((sum, section) => sum + section.text.trim().length, 0)

/** Why `file` cannot be a material's original, checked before anything is sent; undefined when it may be. */
export function originalProblem(file: File): MaterialFileProblem | undefined {
  const format = materialFormatOf(file.name)
  if (!format) return 'materialFormatUnsupported'
  // The Worker refuses it too (`ai_unavailable`), but only once the upload has begun.
  if (transcribedView(format.view) && !transcribesMedia()) return 'materialMediaUntranscribed'
  if (file.size > originalMaxBytes()) return 'fileLargerThan'
  if (file.name.length > materialLimits.fileName) return 'materialFileNameLong'
}

/** How many times a part of an upload is sent before the upload is given up and aborted. */
const partAttempts = 2

/**
 * Stores `file` as a material's original under `key` in a scope (`uploads`, the scope's `…/material-files` path), with
 * its format's media type: in one request, with the SHA-256 of its bytes, which R2 checks, or past
 * `materialFileLimits.partBytes` in R2 multipart parts, which declare no hash, one request each, a failed part sent again, the upload aborted
 * when a part cannot be sent. Answers the stored file.
 */
async function storeOriginal(file: File, key: string, uploads: string, signal: AbortSignal): Promise<MaterialFile> {
  const type = materialFormatOf(file.name)!.type
  const path = `${uploads}/${encodeURIComponent(key)}`
  if (file.size <= materialFileLimits.partBytes) {
    return (await putStoredFile<{ file: MaterialFile }>(`${path}?${new URLSearchParams({ name: file.name })}`, new Blob([file], { type }), signal)).file
  }
  const { parts: count } = await hostedRequest<MaterialPartUpload>(`${path}/uploads`, signal, 'POST', { name: file.name, type, bytes: file.size })
  try {
    const parts: UploadedPart[] = []
    for (let number = 1; number <= count; number++) {
      const part = file.slice((number - 1) * materialFileLimits.partBytes, number * materialFileLimits.partBytes, 'application/octet-stream')
      for (let attempt = 1; ; attempt++) {
        try {
          parts.push(await hostedRequest<UploadedPart>(`${path}/uploads/parts/${number}`, signal, 'PUT', part))
          break
        } catch (error) {
          if (attempt >= partAttempts || signal.aborted) throw error
        }
      }
    }
    return (await hostedRequest<{ file: MaterialFile }>(`${path}/uploads/complete`, signal, 'POST', { parts })).file
  } catch (error) {
    await hostedRequest(`${path}/uploads`, new AbortController().signal, 'DELETE').catch(() => undefined)
    throw error
  }
}

/**
 * Transcribes the stored audio or video original `key` from `file`, decoded here as it is read: its clips go to the
 * Worker `materialTranscriptLimits.roundSegments` at a time, each round's sections handed to `round` as they come.
 */
async function transcribeOriginal(file: File, key: string, uploads: string, signal: AbortSignal, round: (sections: MaterialSection[]) => Promise<void>) {
  const { speechSegments } = await import('@/ui/speech')
  const path = `${uploads}/${encodeURIComponent(key)}/transcript`
  let form = new FormData()
  let clips = 0
  const send = async () => {
    if (!clips) return
    const { sections } = await hostedRequest<MaterialTranscript>(path, signal, 'POST', form)
    form = new FormData()
    clips = 0
    await round(sections)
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
 * its structure, before anything is sent; an audio or video file's by transcription after it is stored, round by round,
 * each round's sections handed to `round`. Answers the stored file and every section, or the problem to show.
 */
export async function importOriginal(file: File, key: string, uploads: string, reading: DocumentReading, signal: AbortSignal,
  round: (sections: MaterialSection[]) => Promise<void> = async () => undefined):
  Promise<{ file: MaterialFile; sections: MaterialSection[] } | { problem: MaterialFileProblem }> {
  const problem = originalProblem(file)
  if (problem) return { problem }
  if (!transcribedView(materialFormatOf(file.name)!.view)) {
    const read = await readSections(file, reading, signal).catch(() => [])
    if (!read.length) return { problem: 'workspaceFileUnreadable' }
    const sections = read.map(section => ({ id: newId(), ...section }))
    const stored = await storeOriginal(file, key, uploads, signal)
    await round(sections)
    return { file: stored, sections }
  }
  const stored = await storeOriginal(file, key, uploads, signal)
  const sections: MaterialSection[] = []
  try {
    await transcribeOriginal(file, key, uploads, signal, async transcript => {
      sections.push(...transcript)
      await round(transcript)
    })
  } catch (error) {
    if (error instanceof UnreadableSpeech && !signal.aborted) return { problem: 'workspaceFileUnreadable' }
    throw error
  }
  return sections.length ? { file: stored, sections } : { problem: 'materialTranscriptEmpty' }
}

/**
 * The writer of a save's sections (`path` the material's route, whose `…/sections` takes them): `add` sends each full
 * batch as sections come, and `finish` sends the rest with the last batch, which completes the save, and answers it.
 * At least one section is held back for the last batch.
 */
export function sectionWriter<T>(path: string, { save }: MaterialSave, signal: AbortSignal) {
  let pending: MaterialSection[] = []
  let from = 0
  const send = (sections: MaterialSection[], last: boolean) =>
    hostedRequest<T>(`${path}/sections`, signal, 'PUT', { save, from, sections, last })
  return {
    async add(sections: MaterialSection[]) {
      pending.push(...sections)
      const batches = sectionBatches(pending)
      for (const batch of batches.slice(0, -1)) {
        await send(batch, false)
        from += batch.length
      }
      pending = batches.at(-1) ?? []
    },
    async finish() {
      const batches = sectionBatches(pending)
      let answer: T | undefined
      for (const [index, batch] of batches.entries()) {
        answer = await send(batch, index === batches.length - 1)
        from += batch.length
      }
      pending = []
      return answer!
    },
  }
}
