import { keysFound, serveStoredObject, sweepBucket } from '../platform/stored-objects'
import { z } from 'zod'
import { formatMediaTime, recordingLimits, recordingMomentCues, recordingTypes, newId, validRecordingCues, type LectureRecording, type RecordingMoment } from '@testready/shared'
import { badRequest, type Bindings, requestBodyLimit, type RequestContext } from '../platform/http'
import { idField, numberParam, revisionField } from '../platform/request'
import { claimedNarration, unsaidNarration } from './narration-clips'

export const recordingUploadLimit = requestBodyLimit(recordingLimits.bytes)

/**
 * A lecture recording as an author saves it: the recording an upload made, with its transcript cues. A cue is either a
 * chapter start or the practice checkpoint's moment, not both.
 */
export const lectureRecordingInput = z.strictObject({
  id: idField,
  contentType: z.enum(recordingTypes),
  durationMs: z.number().int().min(1).max(recordingLimits.durationMs),
  cues: z.array(z.strictObject({
    startMs: z.number().int().min(0), endMs: z.number().int().min(1), text: z.string().trim(),
    chapter: z.string().trim().optional().transform(chapter => chapter || undefined),
    checkpoint: z.literal(true).optional(),
  }).refine(cue => !(cue.checkpoint && cue.chapter !== undefined))).max(recordingLimits.cues),
}).refine(media => validRecordingCues(media.cues, media.durationMs)) satisfies z.ZodType<LectureRecording>

/** A moment of a lecture's recording a learner asks about; the chat checks it against the lecture's own recording. */
export const recordingMomentInput = z.strictObject({ id: idField, revision: revisionField, timeMs: z.number().int().min(0) }) satisfies z.ZodType<RecordingMoment>

/**
 * Stores an uploaded recording of `lecture`, then `commit`s it to the lecture's draft, answering with what `commit`
 * returns, or a conflict when the draft changed since the author read it.
 */
export async function storeRecording(c: RequestContext, lecture: string, commit: (media: LectureRecording) => Promise<object | null>) {
  const bucket = c.env.LECTURE_RECORDINGS
  const contentType = recordingTypes.find(type => type === c.req.header('Content-Type'))
  const durationMs = numberParam(c.req.query('duration'), 1)
  if (!contentType || durationMs > recordingLimits.durationMs) return badRequest()
  const body = await c.req.arrayBuffer()
  const prefix = new Uint8Array(body, 0, Math.min(12, body.byteLength))
  const hasMp4Header = prefix.length === 12 && String.fromCharCode(...prefix.subarray(4, 8)) === 'ftyp'
  const hasMp3Header = prefix.length === 12 && (String.fromCharCode(...prefix.subarray(0, 3)) === 'ID3' ||
    (prefix[0] === 0xff && (prefix[1]! & 0xe0) === 0xe0))
  if (!(contentType === 'video/mp4' ? hasMp4Header : hasMp3Header)) return badRequest()
  const media = { id: newId(), contentType, durationMs, cues: [] }
  const key = `${lecture}/${media.id}`
  await bucket.put(key, body, { httpMetadata: { contentType } })
  // A rejected revision can be removed. An ambiguous D1 failure leaves the object intact.
  const committed = await commit(media)
  if (committed) return c.json(committed, 201)
  await bucket.delete(key)
  return c.json({ error: 'management_conflict' }, 409)
}

export function playRecording(c: RequestContext, lecture: string, media: string) {
  return serveStoredObject(c, c.env.LECTURE_RECORDINGS, `${lecture}/${media}`)
}

/**
 * Transcript passages near the moment a learner asks about. Each links to the recording itself at its cue's moment (a
 * media fragment), which the app opens in the lecture's player instead when it shows the lecture.
 */
export function mediaPassages(lecture: { id: string; learningId: string }, title: string, media: LectureRecording, moment: RecordingMoment) {
  const distance = (start: number, end: number) => Math.max(start - moment.timeMs, moment.timeMs - end, 0)
  return media.cues.map((cue, position) => ({ cue, position, distance: distance(cue.startMs, cue.endMs) }))
    .filter(row => row.distance <= recordingMomentCues.windowMs)
    .sort((a, b) => a.distance - b.distance || a.position - b.position)
    .slice(0, recordingMomentCues.count)
    .sort((a, b) => a.position - b.position)
    .map(({ cue, position }) => {
      const target = { ...moment, timeMs: cue.startMs }
      const href = `/api/v1/learning/learnings/${lecture.learningId}/lectures/${lecture.id}/media/${media.id}?${new URLSearchParams({ revision: String(target.revision) })}#t=${cue.startMs / 1000}`
      return { id: media.id, revision: moment.revision, position, sectionId: media.id, title, edition: '',
        locator: formatMediaTime(cue.startMs), body: cue.text, media: target, href }
    })
}

/**
 * Removes stored recordings that neither the draft nor the publication of their lecture names any longer, and narration
 * clips once no lecture's draft or publication says their beat.
 */
export async function removeUnusedRecordings(env: Bindings) {
  await env.DB.prepare(unsaidNarration).run()
  await sweepBucket(env.LECTURE_RECORDINGS, keys => keysFound(env.DB, `SELECT l.id || '/' || m.value AS key FROM learning_lectures l,
    json_each(json_array(json_extract(l.draft, '$.media.id'), json_extract(l.publication, '$.media.id'))) m
    WHERE m.value IS NOT NULL AND l.id || '/' || m.value IN (SELECT value FROM json_each(?1))
    UNION ALL ${claimedNarration}`, keys), recordingLimits.claimMs)
}
