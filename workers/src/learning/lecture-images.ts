import { canLearn, lectureImageLimits, newId } from '@testready/shared'
import { createImage } from '../ai/capabilities'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { AiProviderError, badRequest, requestBodyLimit, type RequestContext } from '../platform/http'
import { lectureFrom } from '../platform/learning-visibility'
import { AccountRepository, notFound } from '../platform/request'
import { rasterImageContentType, serveStoredObject } from '../platform/stored-objects'
import { author, learningOfItem, staffLearning } from './authoring-store'
import { lectureRead } from './repository'

/**
 * The images authors add to a lecture, for its canvas and its deck's slides, in the private BOARD_MEDIA bucket. Each
 * upload is stored under a fresh key before the row that claims it (`lecture_images`) is written, and the first upload of
 * an id fixes its bytes, so what a published lecture shows never changes under its id, and the sweep, which deletes only
 * keys no row claims, never deletes the bytes of a claim.
 */
const prefix = 'lecture-images/'

export const lectureImageUpload = requestBodyLimit(lectureImageLimits.bytes)

/** Lecture snapshot `snapshot` uses image `id` (SQL expressions): a slide of its deck shows it, or its canvas holds it. */
export const lectureShows = (snapshot: string, id: string) => `(EXISTS (SELECT 1 FROM json_each(${snapshot}, '$.deck.slides') slide
    WHERE json_extract(slide.value, '$.visual.kind') = 'image' AND json_extract(slide.value, '$.visual.media') = ${id})
  OR EXISTS (SELECT 1 FROM json_each(${snapshot}, '$.items') item
    WHERE json_extract(item.value, '$.kind') = 'image' AND json_extract(item.value, '$.media') = ${id}))`

/** The draft or the publication of lecture `l` uses image `i`. */
const inLecture = (l = 'l', i = 'i') => `(${lectureShows(`${l}.draft`, `${i}.id`)} OR ${lectureShows(`${l}.publication`, `${i}.id`)})`

/** D1 claim cleanup: images past their claim window that neither snapshot of their lecture uses (?1 is the window's start). */
export const expiredLectureImages = `DELETE FROM lecture_images AS i WHERE i.created_at < ?1
  AND NOT EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = i.lecture_id AND ${inLecture()})`
/** The live R2 keys among the JSON array ?1, for the sweep of the shared BOARD_MEDIA bucket. */
export const claimedLectureImages = `SELECT object_key AS key FROM lecture_images WHERE object_key IN (SELECT value FROM json_each(?1))`

/** An author edits the lecture's deck and canvas (`edit`), or the AI drafter illustrates it (`plan`). */
type ImageRole = 'edit' | 'plan'
type Stored = 'stored' | 'invalid' | 'limit' | 'missing'
type Generated = Exclude<Stored, 'invalid'> | 'not_allowed' | 'unavailable' | 'rate_limited'

export class LectureImages extends AccountRepository {
  constructor(private readonly c: RequestContext, private readonly lectureId: string) { super(c) }

  /**
   * ?1 to ?6: the author, their session, the lecture, the image, the time and the start of the claim window; `editable`
   * is lecture `l` when the author may `role` it (and generate images, for a `generated` one), with room for image ?4.
   */
  private async scope(id: string, role: ImageRole, generated: boolean) {
    const now = Date.now()
    const args = [...await this.args(), this.lectureId, id, now, now - lectureImageLimits.claimMs] as const
    const allowed = `l.id = ?3 AND ${author(role)}${generated ? ` AND ${liveAccount('?1', learningAccess('ai.image'), '?2')}` : ''}`
    // An image counts while the lecture uses it or within its claim window; a retried upload of the same id does not.
    const room = `(SELECT COUNT(*) FROM lecture_images i WHERE i.lecture_id = l.id AND i.id != ?4
      AND (i.created_at >= ?6 OR ${inLecture()})) < ${lectureImageLimits.perLecture}`
    return { args, allowed, room, from: 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id' }
  }

  /** Why image ?4 cannot be stored now: the lecture is out of the author's reach, or it holds its most images. */
  private async refusal(scope: Awaited<ReturnType<LectureImages['scope']>>): Promise<'limit' | 'missing'> {
    const full = await this.db.prepare(`SELECT NOT (${scope.room}) AS full ${scope.from} WHERE ${scope.allowed}`)
      .bind(...scope.args).first<number>('full')
    return full ? 'limit' : 'missing'
  }

  /**
   * Stores image `id` of the lecture: `invalid` when the bytes are not a supported image, `limit` when the lecture holds
   * its most images, `missing` when the author may not change it. A retried upload keeps the first upload's bytes.
   */
  async store(id: string, bytes: Uint8Array, role: ImageRole = 'edit', generated = false): Promise<Stored> {
    const contentType = rasterImageContentType(bytes)
    if (!contentType || bytes.byteLength > lectureImageLimits.bytes) return 'invalid'
    const scope = await this.scope(id, role, generated)
    if (!await this.db.prepare(`SELECT 1 ${scope.from} WHERE ${scope.allowed} AND ${scope.room}`).bind(...scope.args).first()) {
      return this.refusal(scope)
    }
    const objectKey = `${prefix}${newId()}`
    await this.c.env.BOARD_MEDIA.put(objectKey, bytes, { httpMetadata: { contentType } })
    // The claim rechecks the author and the room after the upload; without it the object has no claim and is swept.
    const [claim] = await this.db.batch([
      this.db.prepare(`INSERT INTO lecture_images (id, lecture_id, created_at, object_key)
        SELECT ?4, l.id, ?5, ?7 ${scope.from} WHERE ${scope.allowed} AND ${scope.room}
        ON CONFLICT(lecture_id, id) DO UPDATE SET created_at = excluded.created_at`).bind(...scope.args, objectKey),
      auditStatement(this.db, {
        actor: this.actor, session: scope.args[1], action: generated ? 'lecture.image_generated' : 'lecture.image_uploaded',
        target: this.lectureId, detail: { imageId: id },
      }, { sql: `changes() > 0 AND ${staffLearning(learningOfItem('lecture', '?1'))}`, args: [this.lectureId] }),
    ])
    return claim!.meta.changes === 1 ? 'stored' : this.refusal(scope)
  }

  get canGenerate() {
    return !!this.c.get('aiMedia').image && canLearn(this.c.get('actor'), 'ai.image')
  }

  /** Generates image `id` from `prompt` with the site's image provider, for an author who may `role` the lecture. */
  private async generated(id: string, prompt: string, role: ImageRole): Promise<Generated> {
    const { c } = this
    const scope = await this.scope(id, role, false)
    if (!await this.db.prepare(`SELECT 1 ${scope.from} WHERE ${scope.allowed} AND ${scope.room}`).bind(...scope.args).first()) {
      return this.refusal(scope)
    }
    if (!canLearn(c.get('actor'), 'ai.image')) return 'not_allowed'
    const config = c.get('aiMedia').image
    if (!config) return 'unavailable'
    if (!(await c.env.LEARNING_AI_LIMIT.limit({ key: this.actor })).success) return 'rate_limited'
    const image = await createImage(config, prompt, c.req.raw.signal)
    const result = await this.store(id, image.bytes, role, true)
    if (result === 'invalid') throw new AiProviderError()
    return result
  }

  /** Generates a new image for the author from `prompt`: its id, or the answer to why it was not made. */
  async generate(prompt: string) {
    const { c } = this
    const id = newId()
    switch (await this.generated(id, prompt, 'edit')) {
      case 'stored': return c.json({ id })
      case 'missing': return notFound(c)
      case 'limit': return c.json({ error: 'image_limit' }, 409)
      case 'not_allowed': return c.json({ error: 'not_allowed' }, 403)
      case 'unavailable': return c.json({ error: 'image_provider_unavailable' }, 503)
      case 'rate_limited': return c.json({ error: 'rate_limited' }, 429)
    }
  }

  /**
   * Illustrates a deck the AI drafter wrote with image `id`: whether it was made. An illustration the AI allowance, the
   * image provider or the lecture's image limit refuses is not made, and the drafter leaves it out of the deck.
   */
  async illustrate(id: string, prompt: string) {
    try {
      return await this.generated(id, prompt, 'plan') === 'stored'
    } catch (error) {
      if (error instanceof AiProviderError) return false
      throw error
    }
  }

  /** Answers an upload of image `id`, whose bytes are the request body. */
  async upload(id: string) {
    const { c } = this
    switch (await this.store(id, new Uint8Array(await c.req.arrayBuffer()))) {
      case 'stored': return c.body(null, 204)
      case 'invalid': return badRequest()
      case 'limit': return c.json({ error: 'image_limit' }, 409)
      case 'missing': return notFound(c)
    }
  }

  /**
   * Serves image `id` to the lecture's authors while it is new or the draft or publication uses it, and to learners who
   * can open the published lecture while its publication uses it.
   */
  async serve(id: string) {
    const key = await this.db.prepare(`SELECT i.object_key ${lectureFrom}
      JOIN lecture_images i ON (i.lecture_id, i.id) = (l.id, ?4)
      WHERE l.id = ?3 AND ((${author('read')} AND (i.created_at >= ?5 OR ${inLecture()}))
        OR (${lectureRead()} AND ${lectureShows('l.publication', 'i.id')}))`)
      .bind(...await this.args(), this.lectureId, id, Date.now() - lectureImageLimits.claimMs).first<string>('object_key')
    return key ? serveStoredObject(this.c, this.c.env.BOARD_MEDIA, key) : notFound(this.c)
  }
}
