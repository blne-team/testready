import { rasterImageFits } from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { collectionStaffAccess, contentAccess, liveAccount, previewItem } from '../platform/access-sql'
import { AccountRepository, notFound } from '../platform/request'
import { claimed, claimedOtherwise, refusedFile, serveStoredObject, storeClaimedFile, uploadedFile } from '../platform/stored-objects'

/**
 * Practice question images, stored files under ids the importing browser chooses, each claimed for one collection
 * (`question_images`) before a draft may name it. SQL on the claim `file`: a draft of its collection or a release names it.
 */
export const questionImageUse = `EXISTS (SELECT 1 FROM question_images i WHERE i.id = file.key
  AND (EXISTS (SELECT 1 FROM catalog_questions q WHERE q.image_id = i.id)
    OR EXISTS (SELECT 1 FROM practice_set_questions q JOIN practice_set_drafts d ON d.id = q.practice_set_id
      WHERE q.image_id = i.id AND d.collection_id = i.collection_id)))`

/** ?1 to ?4: the account, its session, the image and its collection, which the account may edit and the image is free for. */
const editable = `SELECT id FROM collections WHERE id = ?4 AND ${liveAccount('?1', collectionStaffAccess('content.write', '?4'), '?2')}
  AND NOT EXISTS (SELECT 1 FROM question_images other WHERE other.id = ?3 AND other.collection_id != ?4)
  AND NOT ${claimedOtherwise('question_image', '?3')}`

export class QuestionImages extends AccountRepository {
  constructor(private readonly c: RequestContext) { super(c) }

  /**
   * Stores an image for a collection the account may edit, under the id the browser chose: a collection keeps any number
   * of images, so it always has room. Not found when the collection is not the account's to edit or the id is another
   * collection's, `stored_file_conflict` (thrown) when the id holds other bytes.
   */
  async upload(collectionId: string, imageId: string) {
    const { c } = this
    const args = [...await this.args(), imageId, collectionId] as const
    const stored = await storeClaimedFile(c.env, 'question_image', imageId, uploadedFile(c, rasterImageFits), {
      check: this.db.prepare(`SELECT 1 AS room FROM (${editable})`).bind(...args),
      insert: this.db.prepare(`INSERT INTO question_images (id, collection_id) SELECT ?3, id FROM (${editable})
        WHERE ${claimed('question_image', '?3')} ON CONFLICT(id) DO NOTHING`).bind(...args),
      written: this.db.prepare('SELECT 1 FROM question_images WHERE id = ? AND collection_id = ?').bind(imageId, collectionId),
    })
    return stored === 'stored' ? c.body(null, 204) : refusedFile(c, stored)
  }

  /**
   * Serves a question image to staff who may read its collection's content, whatever names it, and to learners who reach
   * a released question that shows it: through its collection's audience, or because its practice set, or a published
   * exam drawing from that set, is a preview item.
   */
  async serve(imageId: string) {
    const key = await this.db.prepare(`SELECT i.id AS key FROM question_images i WHERE i.id = ?3
      AND (${liveAccount('?1', collectionStaffAccess('content.read', 'i.collection_id'), '?2')}
        OR (${liveAccount('?1', '1', '?2')} AND EXISTS (SELECT 1 FROM catalog_questions q JOIN catalog_releases r ON r.id = q.release_id
          JOIN collections c ON c.id = r.collection_id
          WHERE q.image_id = i.id AND ${contentAccess('?1', 'c', `${previewItem('c', 'practice_set', 'r.slug')}
            OR EXISTS (SELECT 1 FROM collection_exams e JOIN json_each(e.publication, '$.sections') section
              WHERE e.collection_id = c.id AND e.published_revision IS NOT NULL AND json_extract(section.value, '$.slug') = r.slug
                AND ${previewItem('c', 'exam', 'e.id')})`)})))`)
      .bind(...await this.args(), imageId).first<string>('key')
    return key ? serveStoredObject(this.c, 'question_image', key) : notFound(this.c)
  }
}
