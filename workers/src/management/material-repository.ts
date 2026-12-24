import { newId, type CollectionManagementPermission, type ManagedMaterial, type MaterialBank, type MaterialDetails, type MaterialDraft, type MaterialSave, type MaterialSectionBatch } from '@testready/shared'
import { collectionStaffAccess } from '../platform/access-sql'
import { batchAnswer, beganSave, fileOfScope, keptSections, pendingFields, insertedSectionBatch, sectionBatch, staleRevisions, writeBatch, type PendingSave } from '../catalog/materials'
import { latestRelease } from '../catalog/repository'
import { StaffRepository } from './staff-repository'

const materialFields = "id, collection_id AS collectionId, json_extract(draft, '$.title') AS title, revision, published_revision AS publishedRevision"
const materialDraft = ({ draft, ...summary }: ManagedMaterial & { draft: string }): MaterialDraft =>
  ({ ...summary, ...JSON.parse(draft) as MaterialDetails })
/** Whether the actor may read every practice set that material draft `draft` (a SQL expression) cites as a question bank. */
const banksReadable = (draft: string) => `NOT EXISTS (SELECT 1 FROM json_each(${draft}, '$.bankSlugs') bank
  WHERE NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.slug = bank.value AND ${collectionStaffAccess('content.read', 'r.collection_id')}))`

/** A collection's materials in the manager workspace. */
export class MaterialRepository extends StaffRepository {
  async canAccessContent(id: string, permission: CollectionManagementPermission, kind: 'collection' | 'practice_set' | 'material' | 'exam' = 'collection') {
    const tables = { collection: 'collections', practice_set: 'practice_set_drafts', material: 'materials', exam: 'collection_exams' }
    const access = await this.accessFor(permission, '1', kind === 'collection' ? 'item.id' : 'item.collection_id')
    return !!await this.db.prepare(`SELECT 1 FROM ${tables[kind]} item WHERE item.id = ? AND ${access.sql}`).bind(id, ...access.args).first()
  }

  async materials(collectionId: string) {
    const access = await this.accessFor('content.read', '1', 'materials.collection_id')
    const banksAccess = await this.accessFor('content.read', '1', 'r.collection_id')
    const [materials, banks] = await this.db.batch<ManagedMaterial | MaterialBank>([
      this.db.prepare(`SELECT ${materialFields} FROM materials WHERE collection_id = ? AND draft IS NOT NULL AND ${access.sql}
        ORDER BY title COLLATE NOCASE, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT r.slug, r.title, c.title AS collectionTitle FROM catalog_releases r
        JOIN collections c ON c.id = r.collection_id
        WHERE ${latestRelease('r')} AND ${banksAccess.sql}
        ORDER BY collectionTitle COLLATE NOCASE, r.title COLLATE NOCASE, r.slug`).bind(...banksAccess.args),
    ])
    return { materials: materials.results as ManagedMaterial[], banks: banks.results as MaterialBank[] }
  }

  /** A collection material's draft details; its sections are read in pages at its revision (`GET /catalog/materials/…`). */
  async material(id: string): Promise<MaterialDraft | null> {
    const access = await this.accessFor('content.read', '1', 'materials.collection_id')
    const row = await this.db.prepare(`SELECT ${materialFields}, draft FROM materials WHERE id = ? AND collection_id IS NOT NULL
      AND draft IS NOT NULL AND ${access.sql}`).bind(id, ...access.args).first<ManagedMaterial & { draft: string }>()
    return row && materialDraft(row)
  }

  /**
   * Begins saving a material's draft: a new material in its collection (`revision` null), or its draft saved at
   * `revision`, with its details naming its original `file` (one uploaded to the collection, `PUT
   * …/collections/:id/material-files/:key`) or none. Answers the save its sections are written in
   * (`writeMaterialSections`); the draft changes when the last batch completes it. A new save replaces one left unfinished.
   */
  async saveMaterial(id: string, collectionId: string, input: Omit<MaterialDetails, 'file'>, file: string | null,
    revision: number | null): Promise<MaterialSave | null> {
    const save = newId()
    const [begun] = await this.db.batch<MaterialSave>(await this.beginMaterialSave(id, collectionId, input, file, revision, save))
    return begun!.results[0] ?? null
  }

  /**
   * Saves a material's draft details at `revision` and keeps its sections (`keepSections`): the save begins and
   * completes in one batch, the draft's sections and passages written again at the new revision, audited as the
   * material's update. Its title and edition stay the draft's, as every passage's search terms hold them. The material's
   * summary; null when the draft is out of reach, saved since, or named another title or edition.
   */
  async saveMaterialDetails(id: string, collectionId: string, input: Omit<MaterialDetails, 'file'>, file: string | null,
    revision: number): Promise<ManagedMaterial | null> {
    const save = newId()
    const begin = await this.beginMaterialSave(id, collectionId, input, file, revision, save,
      "json_extract(draft, '$.title') = json_extract(?4, '$.title') AND json_extract(draft, '$.edition') IS json_extract(?4, '$.edition')")
    const complete = this.db.prepare(`UPDATE materials SET revision = pending_revision, draft = pending, pending = NULL, pending_revision = NULL,
        pending_save = NULL, pending_at = NULL WHERE id = ? AND pending_save = ? RETURNING ${materialFields}`).bind(id, save)
    const statements = [...begin, ...keptSections(this.db, id, save), complete]
    const results = await this.db.batch([...statements, await this.audit({ action: 'material.updated', target: id }), ...staleRevisions(this.db, id)])
    return (results[statements.length - 1]!.results[0] as ManagedMaterial | undefined) ?? null
  }

  /**
   * The statements that begin save `save` of a material's draft (`saveMaterial`), the draft's own condition `guard` (SQL
   * over the details ?4) holding for an existing one, and drop what an unfinished save left.
   */
  private async beginMaterialSave(id: string, collectionId: string, input: Omit<MaterialDetails, 'file'>, file: string | null,
    revision: number | null, save: string, guard = '1') {
    const details = JSON.stringify({ ...input, file: null })
    // ?1 the file, ?2 the collection, ?3 the material, ?4 its details without the file, ?5 the revision it was read at, ?6
    // the save, ?7 when it began.
    const named = fileOfScope('?1', 'f.collection_id = ?2')
    const withFile = `json_set(?4, '$.file', json(${named}))`
    const fileFound = `(?1 IS NULL OR ${named} IS NOT NULL)`
    const access = await this.accessFor('content.write', banksReadable('?4'), revision === null ? 'collections.id' : 'materials.collection_id')
    const begin = revision === null
      ? this.db.prepare(`INSERT INTO materials (id, collection_id, revision, pending, pending_revision, pending_save, pending_at)
          SELECT ?3, id, 0, ${withFile}, 0, ?6, ?7 FROM collections WHERE id = ?2 AND ?5 IS NULL AND ${fileFound} AND ${access.sql}
          ON CONFLICT(id) DO UPDATE SET pending = excluded.pending, pending_save = excluded.pending_save, pending_at = excluded.pending_at
            WHERE materials.collection_id = excluded.collection_id AND materials.draft IS NULL
          RETURNING pending_revision AS revision, pending_save AS save`)
      : this.db.prepare(`UPDATE materials SET pending = ${withFile}, pending_revision = revision + 1, pending_save = ?6, pending_at = ?7
          WHERE id = ?3 AND collection_id = ?2 AND revision = ?5 AND draft IS NOT NULL AND ${guard} AND ${fileFound} AND ${access.sql}
          RETURNING pending_revision AS revision, pending_save AS save`)
    return [begin.bind(file, collectionId, id, details, revision, save, Date.now(), ...access.args), ...beganSave(this.db, id, save)]
  }

  /**
   * Writes a batch of a collection material's save in progress; the last batch makes it the draft, audited as the
   * material's creation or update. What the batch wrote (`writeBatch`), with the material's summary once the draft is
   * saved; null when the material is out of reach.
   */
  async writeMaterialSections(id: string, batch: MaterialSectionBatch) {
    const access = await this.accessFor('content.write', '1', 'm.collection_id')
    const pending = await this.db.prepare(`SELECT ${pendingFields} FROM materials m WHERE m.id = ? AND m.collection_id IS NOT NULL
      AND ${access.sql}`).bind(id, ...access.args).first<PendingSave>()
    if (!pending) return null
    const saved = this.db.prepare(`UPDATE materials AS m SET revision = pending_revision, draft = pending, pending = NULL, pending_revision = NULL,
        pending_save = NULL, pending_at = NULL
      WHERE m.id = ? AND m.pending_save = ? AND ${insertedSectionBatch('?')} RETURNING ${materialFields}`)
      .bind(id, batch.save, batch.sections.length)
    const audit = await this.audit({ action: pending.creating ? 'material.created' : 'material.updated', target: id }, { sql: 'changes() = 1', args: [] })
    return batchAnswer<ManagedMaterial>(await writeBatch(this.db, id, pending, batch, sectionBatch(this.db, id, pending, batch, [saved, audit])), batch.last, 2)
  }

  /**
   * Publishes a material's draft at `revision`, whose sections and searchable passages are written already, or withdraws
   * its publication; the revisions nothing holds then go. The material's summary, or null.
   */
  async publishMaterial(id: string, revision: number, withdraw: boolean): Promise<ManagedMaterial | null> {
    const access = await this.accessFor('content.publish', withdraw ? '1' : banksReadable('materials.draft'), 'materials.collection_id')
    const update = withdraw
      ? this.db.prepare(`UPDATE materials SET publication = NULL, published_revision = NULL
          WHERE id = ? AND collection_id IS NOT NULL AND revision = ? AND published_revision IS NOT NULL AND ${access.sql} RETURNING ${materialFields}`)
      : this.db.prepare(`UPDATE materials SET publication = draft, published_revision = revision
          WHERE id = ? AND collection_id IS NOT NULL AND draft IS NOT NULL AND revision = ? AND published_revision IS NOT revision AND ${access.sql}
          RETURNING ${materialFields}`)
    const [updated] = await this.db.batch<ManagedMaterial>([
      update.bind(id, revision, ...access.args),
      await this.audit({ action: withdraw ? 'material.withdrawn' : 'material.published', target: id, detail: { revision } }),
      ...staleRevisions(this.db, id),
    ])
    return updated!.results[0] ?? null
  }
}
