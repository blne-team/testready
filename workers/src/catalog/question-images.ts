import { rasterImageFits } from '@testready/shared'
import { collectionOpen } from '../access/conditions'
import { ScopedRepository } from '../access/repository'
import { allowed } from '../access/rule'
import type { RequestContext } from '../platform/http'
import { notFound } from '../platform/request'
import { claimed, claimedOtherwise, refusedFile, storedFiles, uploadedFile } from '../platform/stored-objects'
import { practisable } from './releases'

/**
 * Practice question images, stored files under ids the importing browser chooses, each claimed for one collection
 * (`question_images`) before a draft may name it. SQL on the claim `file`: a draft or a release names it.
 */
export const questionImageUse = `(EXISTS (SELECT 1 FROM catalog_questions q WHERE q.organization_id = file.organization_id AND q.image_id = file.key)
  OR EXISTS (SELECT 1 FROM practice_set_questions q WHERE q.organization_id = file.organization_id AND q.image_id = file.key))`

/** Image ?3 is free for collection ?4, which the session may edit. */
const editable = `${allowed('content.write', '?4')} AND NOT EXISTS (SELECT 1 FROM question_images other WHERE other.organization_id = ?1 AND other.id = ?3 AND other.collection_id <> ?4)
  AND NOT ${claimedOtherwise('question_image', '?3')}`

/**
 * A released question shows image `i` where the session practises: in a set it may practise, or one a published exam it may
 * take draws from. A set kept for exams is reached through its exams alone.
 */
const shown = `EXISTS (SELECT 1 FROM catalog_questions q WHERE q.organization_id = ?1 AND q.image_id = i.id
  AND ((${practisable('q.practice_set_id')} AND ${allowed('practice.view', 'q.practice_set_id')})
    OR EXISTS (SELECT 1 FROM collection_exams e JOIN json_each(e.publication, '$.sections') section
      WHERE e.organization_id = ?1 AND e.collection_id = i.collection_id AND json_extract(section.value, '$.setId') = q.practice_set_id AND ${allowed('practice.view', 'e.id')})))`

export class QuestionImages extends ScopedRepository {
  /**
   * Stores an image for a collection the session may edit, under the id the browser chose: a collection keeps any number
   * of images, so it always has room. Not found when the id is another collection's, `stored_file_conflict` (thrown) when
   * it holds other bytes.
   */
  async upload(c: RequestContext, collection: string, image: string) {
    const stored = await storedFiles(c).storeFor({
      check: this.prepare(`SELECT 1 AS room WHERE ${editable}`, image, collection),
      insert: this.prepare(`INSERT INTO question_images (organization_id, id, collection_id) SELECT ?1, ?3, ?4
        WHERE ${editable} AND ${claimed('question_image', '?3')} ON CONFLICT DO NOTHING`, image, collection),
      written: this.db.prepare('SELECT 1 FROM question_images WHERE organization_id = ? AND id = ? AND collection_id = ?').bind(this.scope.organization, image, collection),
    }, 'question_image', image, uploadedFile(c, rasterImageFits))
    return stored === 'stored' ? c.body(null, 204) : refusedFile(c, stored)
  }

  /** Serves a question image to staff who may read its collection's content, and to learners who reach a question that shows it. */
  async serve(c: RequestContext, image: string) {
    const key = await this.prepare(`SELECT i.id AS key FROM question_images i WHERE i.organization_id = ?1 AND i.id = ?3
      AND (${allowed('content.read', 'i.collection_id')} OR (${collectionOpen('i.collection_id')} AND ${shown}))`, image).first<string>('key')
    return key ? storedFiles(c).serve(c, key, { personal: false }) : notFound(c)
  }
}
