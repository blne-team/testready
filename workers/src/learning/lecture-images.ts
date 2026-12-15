import { generateImage, type ImageRefusal } from '../ai/capabilities'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { AiProviderError, fail, type RequestContext } from '../platform/http'
import { lectureFrom, lectureRead } from '../platform/learning-visibility'
import { AccountRepository, notFound } from '../platform/request'
import { fileStorageOf, fileStorageRoom, quotaUse, type FileUse } from '../platform/quotas'
import {
  claimed, claimedOtherwise, claimWindowStart, inClaimWindow, rasterImageContentType, rasterImageFits, refusedFile, serveStoredObject,
  storeClaimedFile, uploadedFile, type FileRefusal, type FileSource,
} from '../platform/stored-objects'
import { lessonObjectsOf, type LessonCopy } from '../platform/lesson-pages'
import { author, learningOfItem, staffLearning } from './authoring-store'

/** The lesson in `copy` of lecture `lecture` uses image `id` (SQL expressions): an image object of its pages shows it. */
const lectureShows = (lecture: string, copy: LessonCopy, id: string) => `EXISTS (SELECT 1 FROM ${lessonObjectsOf(lecture, copy)}
  WHERE json_extract(object.value, '$.kind') = 'image' AND json_extract(object.value, '$.media') = ${id})`

/** The draft or the publication of lecture `l` uses image `i`. */
const inLecture = (l = 'l', i = 'i') => `(${lectureShows(`${l}.id`, 'draft', `${i}.id`)} OR ${lectureShows(`${l}.id`, 'publication', `${i}.id`)})`

/**
 * The images authors add to a lecture's lesson, stored files uploaded under ids the editor chooses or generated, each
 * claimed for its lecture (`lecture_images`). SQL on the claim `file`: its lecture's draft or publication shows it, so what
 * a published lecture shows never changes under its id.
 */
export const lectureImageUse = `EXISTS (SELECT 1 FROM lecture_images i JOIN learning_lectures l ON l.id = i.lecture_id
  WHERE i.id = file.key AND ${inLecture()})`

const from = 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id'
/**
 * ?1 to ?6: the author, their session, the lecture, the image (null for one not yet made), the start of the claim window
 * and the image's size (0 for one not yet made). A staff learning's lecture has room for any number of images; the images
 * of a learner's own learning count toward the learner's stored files (`files`), and the author of one is its owner.
 */
const room = (files: FileUse) => `(g.owner_id IS NULL OR ${fileStorageRoom(files, '?1', '?5', '?6', '?4')})`
/** The check of `room`, with the author's stored files and quota for its refusal. */
const roomColumns = 'CASE WHEN g.owner_id IS NULL THEN 1 ELSE storage.room END AS room, storage.used, storage.quota'
const withStorage = (files: FileUse) => `, ${fileStorageOf(files, '?1', '?5', '?6', '?4')}`
/** Lecture `l` is the lecture ?3 the author may edit (and generate images for, when `generated`), and image ?4 is free for it. */
const editable = (generated: boolean) => `l.id = ?3 AND ${author('edit')}${generated ? ` AND ${liveAccount('?1', learningAccess('ai.image'), '?2')}` : ''}
  AND NOT EXISTS (SELECT 1 FROM lecture_images other WHERE other.id = ?4 AND other.lecture_id != l.id)
  AND NOT ${claimedOtherwise('lecture_image', '?4')}`

export class LectureImages extends AccountRepository {
  constructor(private readonly c: RequestContext, private readonly lectureId: string, private readonly files: FileUse) { super(c) }

  private async imageArgs(id: string | null, bytes: number) { return [...await this.args(), this.lectureId, id, claimWindowStart(), bytes] as const }

  /**
   * Stores image `id` of the lecture: refused as `invalid` when the bytes are not a supported image, past the site's
   * upload limit or, in an own learning, past its owner's file quota, `missing` when the author may not change it or
   * the id is another lecture's. Other bytes under the id throw `StoredFileConflict`; a retried upload of the same bytes
   * succeeds.
   */
  async store(id: string, source: FileSource, generated = false) {
    const args = await this.imageArgs(id, 'bytes' in source ? source.bytes.byteLength : source.file.bytes)
    return storeClaimedFile(this.c.env, 'lecture_image', id, source, {
      check: this.db.prepare(`SELECT ${roomColumns} ${from}${withStorage(this.files)} WHERE ${editable(generated)}`).bind(...args),
      insert: this.db.prepare(`INSERT INTO lecture_images (id, lecture_id)
        SELECT ?4, l.id ${from} WHERE ${editable(generated)} AND ${room(this.files)} AND ${claimed('lecture_image', '?4')}
        ON CONFLICT(id) DO NOTHING`).bind(...args),
      with: [auditStatement(this.db, {
        actor: this.actor, session: args[1], action: generated ? 'lecture.image_generated' : 'lecture.image_uploaded',
        target: this.lectureId, detail: { imageId: id },
      }, { sql: `changes() > 0 AND ${staffLearning(learningOfItem('lecture', '?1'))}`, args: [this.lectureId] })],
      written: this.db.prepare('SELECT 1 FROM lecture_images WHERE id = ? AND lecture_id = ?').bind(id, this.lectureId),
    })
  }

  /** The answer for an image that was not stored or generated. */
  private refused(reason: Exclude<FileRefusal, 'invalid'> | ImageRefusal) {
    const { c } = this
    switch (reason) {
      case 'not_allowed': return fail(c, 'not_allowed', 403)
      case 'unavailable': return fail(c, 'image_provider_unavailable', 503)
      case 'rate_limited': return fail(c, 'rate_limited', 429)
      default: return refusedFile(c, reason, 'image_too_large')
    }
  }

  /**
   * Generates a new image of the lecture from `prompt` with the site's image provider, for an author who may edit it and
   * generate images: its id, or the answer to why it was not made.
   */
  async generate(prompt: string) {
    const { c } = this
    // Whether a new image would be stored, before the model is asked for it: room for one more byte.
    const before = await this.db.prepare(`SELECT ${roomColumns} ${from}${withStorage(this.files)} WHERE ${editable(false)}`)
      .bind(...await this.imageArgs(null, 1)).first<{ room: number; used: number; quota: number }>()
    if (!before?.room) return this.refused(before ? { files: quotaUse(before) } : 'missing')
    const image = await generateImage(c, prompt, c.req.raw.signal, (id, bytes) => this.store(id, { bytes, contentType: rasterImageContentType(bytes) }, true))
    if (typeof image === 'string') return this.refused(image)
    if (image.stored === 'invalid') throw new AiProviderError()
    return image.stored === 'stored' ? c.json({ id: image.id }) : this.refused(image.stored!)
  }

  /** Answers an upload of image `id`, whose bytes are the request body. */
  async upload(id: string) {
    const stored = await this.store(id, uploadedFile(this.c, rasterImageFits))
    return stored === 'stored' ? this.c.body(null, 204) : refusedFile(this.c, stored, 'image_too_large')
  }

  /**
   * Serves image `id` to the lecture's authors while it is new or the draft or publication uses it, and to learners who
   * can open the published lecture while its publication uses it.
   */
  async serve(id: string) {
    const key = await this.db.prepare(`SELECT i.id AS key ${lectureFrom}
      JOIN lecture_images i ON i.id = ?4 AND i.lecture_id = l.id
      WHERE l.id = ?3 AND ((${author('read')} AND (${inClaimWindow('i.id', '?5')} OR ${inLecture()}))
        OR (${lectureRead()} AND ${lectureShows('l.id', 'publication', 'i.id')}))`)
      .bind(...await this.args(), this.lectureId, id, claimWindowStart()).first<string>('key')
    return key ? serveStoredObject(this.c, 'lecture_image', key) : notFound(this.c)
  }
}
