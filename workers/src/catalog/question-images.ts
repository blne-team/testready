import { questionImageLimits } from '@testready/shared'
import { badRequest, requestBodyLimit, type Bindings, type RequestContext } from '../platform/http'
import { collectionStaffAccess, contentAccess, liveAccount, previewItem } from '../platform/access-sql'
import { AccountRepository, notFound } from '../platform/request'
import { keysFound, rasterImageContentType, serveStoredObject, sweepBucket } from '../platform/stored-objects'

export const questionImageUpload = requestBodyLimit(questionImageLimits.bytes)

/** References that keep a question image alive. */
const named = `(EXISTS (SELECT 1 FROM catalog_questions q WHERE q.image_id = question_images.id)
  OR EXISTS (SELECT 1 FROM resource_drafts d, json_each(d.questions) q
    WHERE d.collection_id = question_images.collection_id AND json_extract(q.value, '$.image.id') = question_images.id))`

export class QuestionImages extends AccountRepository {
  constructor(private readonly c: RequestContext) { super(c) }

  /**
   * Stores an image for a collection the account may edit. Image ids are new UUIDs from the uploading browser, so the
   * first write of an id fixes its bytes and a repeat is a retry. The row is claimed after the bytes exist, so a draft
   * can name only a stored image, and an id never moves to another collection. Bytes whose claim fails are swept.
   */
  async upload(collectionId: string, imageId: string) {
    const { c } = this
    const body = await c.req.arrayBuffer()
    const contentType = rasterImageContentType(new Uint8Array(body))
    if (!contentType) return badRequest()
    const args = [...await this.args(), imageId, collectionId] as const
    const editable = `SELECT id FROM collections WHERE id = ?4 AND ${liveAccount('?1', collectionStaffAccess('content.write', '?4'), '?2')}`
    if (!await this.db.prepare(editable).bind(...args).first()) return notFound(c)
    await c.env.QUESTION_MEDIA.put(imageId, body, { onlyIf: new Headers({ 'If-None-Match': '*' }), httpMetadata: { contentType } })
    const claimed = await this.db.prepare(`INSERT INTO question_images (id, collection_id, created_at) SELECT ?3, id, ?5 FROM (${editable}) WHERE true
      ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at WHERE question_images.collection_id = excluded.collection_id
      RETURNING id`).bind(...args, Date.now()).first()
    return claimed ? c.body(null, 204) : notFound(c)
  }

  async serveForStaff(imageId: string) {
    const visible = await this.db.prepare(`SELECT 1 FROM question_images
      WHERE id = ?3 AND ${liveAccount('?1', collectionStaffAccess('content.read', 'question_images.collection_id'), '?2')}`)
      .bind(...await this.args(), imageId).first()
    return visible ? this.serve(imageId) : notFound(this.c)
  }

  /**
   * A question image for a learner who reaches a question that shows it: through its collection's audience, or because
   * its practice set, or a published exam drawing from that set, is a preview item.
   */
  async serveForLearner(imageId: string) {
    const visible = await this.db.prepare(`SELECT 1 FROM catalog_questions q JOIN catalog_releases r ON r.id = q.release_id
      JOIN collections c ON c.id = r.collection_id
      WHERE q.image_id = ?3 AND ${contentAccess('?1', 'c', `${previewItem('c', 'practice_set', 'r.slug')}
        OR EXISTS (SELECT 1 FROM collection_exams e JOIN json_each(e.publication, '$.sections') section
          WHERE e.collection_id = c.id AND e.published_revision IS NOT NULL AND json_extract(section.value, '$.slug') = r.slug
            AND ${previewItem('c', 'exam', 'e.id')})`)} AND ${liveAccount('?1', '1', '?2')} LIMIT 1`)
      .bind(...await this.args(), imageId).first()
    return visible ? this.serve(imageId) : notFound(this.c)
  }

  private serve(imageId: string) {
    return serveStoredObject(this.c, this.c.env.QUESTION_MEDIA, imageId, { immutableForSeconds: questionImageLimits.browserCacheSeconds })
  }
}

/** Removes images past their claim window that no draft or release names, then the stored bytes no image row claims. */
export async function removeUnusedQuestionImages(env: Bindings) {
  await env.DB.prepare(`DELETE FROM question_images WHERE created_at < ? AND NOT ${named}`)
    .bind(Date.now() - questionImageLimits.claimMs).run()
  await sweepBucket(env.QUESTION_MEDIA, keys => keysFound(env.DB,
    'SELECT id AS key FROM question_images WHERE id IN (SELECT value FROM json_each(?1))', keys), questionImageLimits.claimMs)
}
