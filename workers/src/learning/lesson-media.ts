import { formatMediaTime, lessonMediaLimits, lessonMediaTypes, validMediaCues, type LessonMedia, type LessonMediaMoment } from '@testready/shared'
import { badRequest, fields, integer, textField, uuid, type Bindings, requestBodyLimit, type RequestContext } from '../platform/http'

export const mediaUploadLimit = requestBodyLimit(lessonMediaLimits.bytes)

export function readLessonMedia(value: unknown): LessonMedia | null {
  if (value === null) return null
  const media = fields(value)
  const id = textField(media.id, uuid)
  const contentType = lessonMediaTypes.find(type => type === media.contentType)
  const durationMs = integer(media.durationMs, 1)
  if (!contentType || durationMs > lessonMediaLimits.durationMs || !Array.isArray(media.cues) || media.cues.length > lessonMediaLimits.cues) return badRequest()
  const cues = media.cues.map(raw => {
    const cue = fields(raw)
    if (typeof cue.text !== 'string' || (cue.chapter !== undefined && typeof cue.chapter !== 'string') ||
        (cue.checkpoint !== undefined && (cue.checkpoint !== true || cue.chapter !== undefined))) return badRequest()
    return { startMs: integer(cue.startMs, 0), endMs: integer(cue.endMs, 1), text: cue.text.trim(),
      ...(cue.chapter?.trim() && { chapter: cue.chapter.trim() }), ...(cue.checkpoint === true && { checkpoint: true as const }) }
  })
  if (!validMediaCues(cues, durationMs)) return badRequest()
  return { id, contentType, durationMs, cues }
}

export function readMediaMoment(value: unknown): LessonMediaMoment {
  const moment = fields(value)
  const timeMs = integer(moment.timeMs, 0)
  if (timeMs > lessonMediaLimits.durationMs) return badRequest()
  return { id: textField(moment.id, uuid), revision: integer(moment.revision, 0), timeMs }
}

export async function storeLessonMedia(c: RequestContext, lesson: string, commit: (media: LessonMedia) => Promise<boolean>) {
  const bucket = c.env.LESSON_MEDIA
  if (!bucket) return c.json({ error: 'media_unavailable' }, 503)
  const contentType = lessonMediaTypes.find(type => type === c.req.header('Content-Type'))
  const durationMs = integer(Number(c.req.query('duration')), 1)
  if (!contentType || durationMs > lessonMediaLimits.durationMs) return badRequest()
  const body = await c.req.arrayBuffer()
  const prefix = new Uint8Array(body, 0, Math.min(12, body.byteLength))
  const hasMp4Header = prefix.length === 12 && String.fromCharCode(...prefix.subarray(4, 8)) === 'ftyp'
  const hasMp3Header = prefix.length === 12 && (String.fromCharCode(...prefix.subarray(0, 3)) === 'ID3' ||
    (prefix[0] === 0xff && (prefix[1]! & 0xe0) === 0xe0))
  if (body.byteLength > lessonMediaLimits.bytes || !(contentType === 'video/mp4' ? hasMp4Header : hasMp3Header)) return badRequest()
  const media = { id: crypto.randomUUID(), contentType, durationMs, cues: [] }
  const key = `${lesson}/${media.id}`
  await bucket.put(key, body, { httpMetadata: { contentType } })
  // A rejected revision can be removed. An ambiguous D1 failure leaves the object intact.
  if (await commit(media)) return c.json({ media }, 201)
  await bucket.delete(key)
  return c.json({ error: 'management_conflict' }, 409)
}

export async function playLessonMedia(c: RequestContext, lesson: string, media: string) {
  const bucket = c.env.LESSON_MEDIA
  const missing = () => c.json({ error: 'not_found' }, 404)
  if (!bucket) return c.json({ error: 'media_unavailable' }, 503)
  const key = `${lesson}/${media}`
  const ranged = c.req.header('Range') && !c.req.header('If-Range')
  const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  if (c.req.method === 'HEAD') {
    const object = await bucket.head(key)
    if (!object) return missing()
    object.writeHttpMetadata(headers)
    headers.set('Content-Length', String(object.size))
    headers.set('ETag', object.httpEtag)
    return new Response(null, { headers })
  }
  let object: R2ObjectBody | null
  try {
    object = await bucket.get(key, ranged ? { range: c.req.raw.headers } : undefined)
  } catch (error) {
    if (!(error instanceof Error) || !error.message.endsWith('(10039)')) throw error
    const head = await bucket.head(key)
    if (!head) return missing()
    headers.set('Content-Range', `bytes */${head.size}`)
    return new Response(null, { status: 416, headers })
  }
  if (!object) return missing()
  headers.set('ETag', object.httpEtag)
  object.writeHttpMetadata(headers)
  const range = object.range
  if (ranged && range && 'offset' in range && 'length' in range && range.offset !== undefined && range.length !== undefined) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`)
    headers.set('Content-Length', String(range.length))
    return new Response(object.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(object.size))
  return new Response(object.body, { headers })
}

/** The tutor reads at most `count` transcript cues within `windowMs` of the moment a learner asks about. */
const momentCues = { windowMs: 15_000, count: 5 } as const

export function mediaPassages(lesson: string, title: string, media: LessonMedia, moment: LessonMediaMoment) {
  const distance = (start: number, end: number) => Math.max(start - moment.timeMs, moment.timeMs - end, 0)
  return media.cues.map((cue, position) => ({ cue, position, distance: distance(cue.startMs, cue.endMs) }))
    .filter(row => row.distance <= momentCues.windowMs)
    .sort((a, b) => a.distance - b.distance || a.position - b.position)
    .slice(0, momentCues.count)
    .sort((a, b) => a.position - b.position)
    .map(({ cue, position }) => {
      const target = { ...moment, timeMs: cue.startMs }
      const query = new URLSearchParams({ media: target.id, revision: String(target.revision), at: String(target.timeMs) })
      return { id: media.id, revision: moment.revision, position, sectionId: media.id, title, edition: '',
        locator: formatMediaTime(cue.startMs), body: cue.text, media: target, href: `/#/learning/${lesson}?${query}` }
    })
}

/** Uploads are stored before their draft commit, so objects younger than this are left for that commit to claim. */
const uploadClaimWindowMs = 24 * 60 * 60 * 1000

export async function removeUnusedLessonMedia(env: Bindings) {
  const bucket = env.LESSON_MEDIA
  if (!bucket) return
  const { results } = await env.DB.prepare(`SELECT l.id || '/' || m.value AS key FROM learning_lessons l,
    json_each(json_array(json_extract(l.draft, '$.media.id'), json_extract(l.publication, '$.media.id'))) m
    WHERE m.value IS NOT NULL`).all<{ key: string }>()
  const used = new Set(results.map(row => row.key))
  const settled = Date.now() - uploadClaimWindowMs
  let cursor: string | undefined
  do {
    const page = await bucket.list({ cursor })
    const unused = page.objects.filter(object => !used.has(object.key) && object.uploaded.getTime() < settled).map(object => object.key)
    if (unused.length) await bucket.delete(unused)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}
