import { rasterImageFits } from '@testready/shared'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { allowed, inPerson } from '../../access/sql/rule'
import type { RequestContext } from '../../platform/web/http'
import { notFound } from '../../platform/web/request'
import { claimed, claimedOtherwise, refusedFile, storedFiles, uploadedFile } from '../../platform/storage/stored-objects'
import { attemptOpens, itemOpens } from './attempts'
import { examOpens, setOpens } from './releases'

/**
 * Practice question images, stored files under ids the importing browser chooses, each claimed for one collection
 * (`question_images`) before a draft may name it. SQL on the claim `file`: a draft or a release names it.
 */
export const questionImageUse = `(EXISTS (SELECT 1 FROM catalog_questions q WHERE q.organization_id = file.organization_id AND q.image_id = file.key)
  OR EXISTS (SELECT 1 FROM practice_set_questions q WHERE q.organization_id = file.organization_id AND q.image_id = file.key))`

/** Image ?3 is free for collection ?4, which the session may edit. */
const editable = `${allowed('content.write', '?4')} AND NOT EXISTS (SELECT 1 FROM question_images other WHERE other.organization_id = ?1 AND other.id = ?3 AND other.collection_id <> ?4)
  AND NOT ${claimedOtherwise('question_image', '?3')}`

const showing = 'catalog_questions q ON q.organization_id = ?1 AND q.image_id = image.id'
/** The ways the session may come to see image ?3, any one of which is enough: each a query that finds the image where it may. */
const seen = [
  // They may read what its collection's staff work on.
  `SELECT image.id AS key FROM question_images image WHERE image.organization_id = ?1 AND image.id = ?3 AND ${allowed('content.read', 'image.collection_id')}`,
  // A released set they may practise shows it.
  `SELECT image.id FROM question_images image JOIN ${showing} WHERE image.organization_id = ?1 AND image.id = ?3 AND ${setOpens('q.practice_set_id', 'image.collection_id')}`,
  // A published exam they may open draws from a set that shows it.
  `SELECT image.id FROM question_images image JOIN ${showing} JOIN collection_exams e ON e.organization_id = ?1 AND e.collection_id = image.collection_id
    JOIN json_each(e.publication, '$.sections') section ON json_extract(section.value, '$.setId') = q.practice_set_id
    WHERE image.organization_id = ?1 AND image.id = ?3 AND ${examOpens('e')}`,
  // An attempt of the person's own shows it, whatever has been published since.
  `SELECT q.image_id FROM catalog_questions q JOIN attempt_items i ON (i.organization_id, i.practice_set_id, i.version, i.question_id) = (?1, q.practice_set_id, q.version, q.id)
    JOIN attempts a ON (a.organization_id, a.member_id, a.id) = (?1, i.member_id, i.attempt_id)
    WHERE q.organization_id = ?1 AND q.image_id = ?3 AND i.member_id = ${me} AND ${inPerson} AND ${attemptOpens} AND ${itemOpens}`,
]
const seenBySession = `${withMe} ${seen.join(' UNION ALL ')} LIMIT 1`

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

  /** Serves a question image to whoever has a reason to see it. */
  async serve(c: RequestContext, id: string) {
    const key = await this.prepare(seenBySession, id).first<string>('key')
    return key ? storedFiles(c).serve(c, key, { personal: false }) : notFound(c)
  }
}
