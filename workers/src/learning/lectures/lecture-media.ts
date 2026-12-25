import { lectureOpens } from '../../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { allowed } from '../../access/sql/rule'
import { generateImage, type ImageRefusal } from '../../ai/media/capabilities'
import { AiProviderError, badRequest, fail, type RequestContext } from '../../platform/web/http'
import { notFound } from '../../platform/web/request'
import { fileStorageOf, fileStorageRoom, quotaUse, type FileUse } from '../../platform/storage/quotas'
import { lessonMediaFits, lessonMediaKind, type LessonMediaKind } from '@testready/shared'
import {
  claimed, claimedOtherwise, claimWindowStart, inClaimWindow, rasterImageContentType, refusedFile, storedFiles,
  uploadedFile, type FileRefusal, type FileSource,
} from '../../platform/storage/stored-objects'
import { lessonObjectsOf, type LessonCopy } from '../../platform/storage/lesson-pages'
import { author, learningOfItem, ofKind, showsMedia, staffLearning } from '../authoring/store'

/** The lesson in `copy` of lecture `lecture` (a SQL expression) uses its file `m` (a `lecture_media` row): an object of its pages shows it. */
const lectureShows = (lecture: string, copy: LessonCopy, m = 'm') =>
  `EXISTS (SELECT 1 FROM ${lessonObjectsOf(lecture, copy, `${m}.organization_id`)} WHERE ${showsMedia('object', m)})`

/** The draft or the publication of lecture `l` uses its file `m`. */
const inLecture = (l = 'l', m = 'm') => `(${lectureShows(`${l}.id`, 'draft', m)} OR ${lectureShows(`${l}.id`, 'publication', m)})`

/**
 * The files authors add to a lecture's lesson (`lecture_media`): images and animations, stored files uploaded under ids
 * the editor chooses, or images generated, each claimed for its lecture with the kind of object it is for. SQL on the
 * claim `file`: its lecture's draft or publication shows it, so what a published lecture shows never changes under its id.
 */
export const lectureMediaUse = `EXISTS (SELECT 1 FROM lecture_media m JOIN learning_lectures l ON l.organization_id = m.organization_id AND l.id = m.lecture_id
  WHERE m.organization_id = file.organization_id AND m.id = file.key AND ${inLecture()})`

const { from } = ofKind.lecture
/**
 * ?3 to ?7: the lecture, the file (null for an image not yet made), the start of the claim window, the file's size (0 for an
 * image not yet made) and the kind of object it is for. A staff learning's lecture has room for any number of files; the
 * files of a member's own learning count toward their stored files (`files`), and the author of one is its owner.
 */
const room = (files: FileUse) => `(g.owner_id IS NULL OR ${fileStorageRoom(files, me, '?5', '?6', '?4')})`
/** The check of `room`, with the author's stored files and quota for its refusal. */
const roomColumns = 'CASE WHEN g.owner_id IS NULL THEN 1 ELSE storage.room END AS room, storage.used, storage.quota'
const withStorage = (files: FileUse) => `, ${fileStorageOf(files, me, '?5', '?6', '?4')}`
/** Lecture `l` is the lecture ?3 the author may edit (and generate images for, when `generated`), and file ?4 is free for it. */
const editable = (generated: boolean) => `l.organization_id = ?1 AND l.id = ?3 AND ${author('edit')}${generated ? ` AND ${allowed('images.generate', '?1')}` : ''}
  AND NOT EXISTS (SELECT 1 FROM lecture_media other WHERE other.organization_id = ?1 AND other.id = ?4 AND (other.lecture_id != l.id OR other.kind != ?7))
  AND NOT ${claimedOtherwise('lecture_media', '?4')}`

export class LectureMedia extends ScopedRepository {
  constructor(private readonly c: RequestContext, private readonly lectureId: string, private readonly files: FileUse) { super(c.get('scope')) }

  /**
   * Stores file `id` of the lecture, for objects of `kind`: refused as `invalid` when the bytes are not of their type,
   * past the organization's upload limit or, in an own learning, past its owner's file quota, `missing` when the author may
   * not change it or the id is another lecture's or another kind's. Other bytes under the id throw `StoredFileConflict`; a
   * retried upload of the same bytes succeeds.
   */
  private async store(id: string, kind: LessonMediaKind, source: FileSource, generated = false) {
    const args = [this.lectureId, id, claimWindowStart(), 'bytes' in source ? source.bytes.byteLength : source.file.bytes, kind] as const
    return storedFiles(this.c).storeFor({
      check: this.prepare(`${withMe} SELECT ${roomColumns} ${from}${withStorage(this.files)} WHERE ${editable(generated)}`, ...args),
      insert: this.prepare(`${withMe} INSERT INTO lecture_media (organization_id, id, lecture_id, kind)
        SELECT ?1, ?4, l.id, ?7 ${from} WHERE ${editable(generated)} AND ${room(this.files)} AND ${claimed('lecture_media', '?4')} ON CONFLICT DO NOTHING`, ...args),
      with: [generated
        ? this.audit({ action: 'lecture.image_generated', target: this.lectureId, detail: { mediaId: id } }, this.staffs)
        : this.audit({ action: 'lecture.media_uploaded', target: this.lectureId, detail: { mediaId: id, kind } }, this.staffs)],
      written: this.db.prepare('SELECT 1 FROM lecture_media WHERE organization_id = ? AND id = ? AND lecture_id = ? AND kind = ?').bind(this.scope.organization, id, this.lectureId, kind),
    }, 'lecture_media', id, source)
  }

  /** The statement before changed the lecture of a staff learning, which is audited. */
  private get staffs() { return { sql: `changes() > 0 AND ${staffLearning(learningOfItem('lecture', '?3'))}`, args: [this.lectureId] } }

  /** The answer for a file that was not stored, or an image not generated. */
  private refused(reason: Exclude<FileRefusal, 'invalid'> | ImageRefusal) {
    const { c } = this
    switch (reason) {
      case 'not_allowed': return fail(c, 'not_allowed', 403)
      case 'unavailable': return fail(c, 'image_provider_unavailable', 503)
      case 'rate_limited': return fail(c, 'rate_limited', 429)
      default: return refusedFile(c, reason)
    }
  }

  /**
   * Generates a new image of the lecture from `prompt` with the site's image provider, for an author who may edit it and
   * generate images: its id, or the answer to why it was not made.
   */
  async generate(prompt: string) {
    const { c } = this
    // Whether a new image would be stored, before the model is asked for it: room for one more byte.
    const before = await this.prepare(`${withMe} SELECT ${roomColumns} ${from}${withStorage(this.files)} WHERE ${editable(false)}`,
      this.lectureId, null, claimWindowStart(), 1, 'image').first<{ room: number; used: number; quota: number }>()
    if (!before?.room) return this.refused(before ? { files: quotaUse(before) } : 'missing')
    const image = await generateImage(c, prompt, c.req.raw.signal,
      (id, bytes) => this.store(id, 'image', { bytes, contentType: rasterImageContentType(bytes) }, true))
    if (typeof image === 'string') return this.refused(image)
    if (image.stored === 'invalid') throw new AiProviderError()
    return image.stored === 'stored' ? c.json({ id: image.id }) : this.refused(image.stored!)
  }

  /**
   * Answers an upload of file `id`, whose bytes are the request body: its media type says which kind of lesson object it
   * is for (`lessonMediaKind`), and its first bytes must be of that type.
   */
  async upload(id: string) {
    const file = uploadedFile(this.c, lessonMediaFits)
    const kind = lessonMediaKind(file.file.type)
    if (!kind) return badRequest()
    const stored = await this.store(id, kind, file)
    return stored === 'stored' ? this.c.body(null, 204) : refusedFile(this.c, stored)
  }

  /**
   * Serves file `id` to the lecture's authors while it is new or the draft or publication uses it, and to learners who
   * can open the published lecture while its publication uses it.
   */
  async serve(id: string) {
    const row = await this.prepare(`SELECT m.id AS key, g.owner_id IS NOT NULL AS own ${from} JOIN lecture_media m ON m.organization_id = ?1 AND m.id = ?4 AND m.lecture_id = l.id
      WHERE l.organization_id = ?1 AND l.id = ?3 AND ((${author('read')} AND (${inClaimWindow('m.id', '?5')} OR ${inLecture()}))
        OR (${lectureOpens('l', 'g')} AND ${lectureShows('l.id', 'publication')}))`, this.lectureId, id, claimWindowStart()).first<{ key: string; own: number }>()
    // An own learning's files are its learner's private data, which the browser keeps nothing of.
    return row ? storedFiles(this.c).serve(this.c, row.key, { personal: !!row.own }) : notFound(this.c)
  }
}
