import {
  newId, pageLimits, type ItemPage, type ManagedMaterial, type MaterialDetails, type MaterialDraft, type MaterialSave, type MaterialSectionBatch,
} from '@testready/shared'
import { authored, lastChange, stateOf } from '../../access/sql/authored'
import { allowed } from '../../access/sql/rule'
import { batchAnswer, completesSave, fileOfScope, MaterialStore, pendingFields, savedPending, type PendingSave } from '../../catalog/materials/materials'
import { AuditSql } from '../../platform/audit'
import { pageOf } from '../../platform/web/http'
import { sortCursorOf, type SortCursor } from '../../platform/web/request'

const listed = `m.id, m.collection_id AS collectionId, json_extract(m.draft, '$.title') AS title, m.revision, m.published_revision AS publishedRevision, ${lastChange('m.id')} AS changed`
type MaterialRow = Omit<ManagedMaterial, 'state' | 'changed' | 'can'> & { changed: string | null }
type DraftInput = Omit<MaterialDetails, 'file'>

/** The practice sets details `details` (a SQL expression) name are ones the session may read, or ones the draft of material ?3 names already. */
const setsReadable = (details: string) => `NOT EXISTS (SELECT 1 FROM json_each(${details}, '$.practiceSetIds') named
  WHERE NOT (EXISTS (SELECT 1 FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = named.value) AND ${allowed('content.read', 'named.value')})
    AND NOT EXISTS (SELECT 1 FROM materials now, json_each(now.draft, '$.practiceSetIds') kept WHERE now.organization_id = ?1 AND now.id = ?3 AND kept.value = named.value))`

/** A collection's materials in the manager workspace. */
export class MaterialRepository extends MaterialStore {
  /** A page of a collection's materials, by title. */
  async materials(collection: string, cursor: SortCursor | null): Promise<ItemPage<ManagedMaterial>> {
    const title = "json_extract(m.draft, '$.title') COLLATE NOCASE"
    const { results } = await this.prepare(`SELECT ${listed} FROM materials m WHERE m.organization_id = ?1 AND m.collection_id = ?3 AND m.draft IS NOT NULL
      AND ${allowed('content.read', 'm.id')} AND ${cursor ? `(${title}, m.id) > (?4, ?5)` : '1'} ORDER BY ${title}, m.id LIMIT ${pageLimits.managerMaterials + 1}`,
    collection, ...cursor ?? []).all<MaterialRow>()
    const { page, last } = pageOf(results, pageLimits.managerMaterials)
    return { items: await authored(this.scope, page, stateOf), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  /** A collection material's draft details; its sections are read in pages at its revision (`Materials.read`). */
  async material(id: string): Promise<MaterialDraft | null> {
    const row = await this.prepare(`SELECT ${listed}, m.draft, (SELECT json_group_array(json_object('id', d.id, 'title', d.title)) FROM json_each(m.draft, '$.practiceSetIds') named
        JOIN practice_sets d ON d.organization_id = ?1 AND d.id = named.value WHERE ${allowed('content.read', 'd.id')}) AS practiceSets
      FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3 AND m.collection_id IS NOT NULL AND m.draft IS NOT NULL AND ${allowed('content.read', 'm.id')}`, id)
      .first<MaterialRow & { draft: string; practiceSets: string }>()
    if (!row) return null
    const { draft, practiceSets, ...summary } = row
    return { ...(await authored(this.scope, [summary], stateOf))[0]!, ...JSON.parse(draft) as MaterialDetails, practiceSets: JSON.parse(practiceSets) }
  }

  /** The material as its collection lists it. */
  async summary(id: string): Promise<ManagedMaterial | null> {
    const row = await this.prepare(`SELECT ${listed} FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3 AND m.draft IS NOT NULL AND ${allowed('content.read', 'm.id')}`, id).first<MaterialRow>()
    return row && (await authored(this.scope, [row], stateOf))[0]!
  }

  /**
   * Begins saving a material's draft: a new material in its collection (`revision` null), or its draft saved at
   * `revision`, with its details naming its original `file` (one uploaded to the collection) or none. Answers the save its
   * sections are written in (`writeSections`); the draft changes when the last batch completes it. A new save replaces one
   * left unfinished.
   */
  async save(id: string, collection: string, input: DraftInput, file: string | null, revision: number | null): Promise<MaterialSave | null> {
    const { statements, begun } = this.begin(id, collection, input, file, revision, newId())
    return ((await this.db.batch(statements))[begun]!.results[0] as MaterialSave | undefined) ?? null
  }

  /**
   * Saves a material's draft details at `revision` and keeps its sections (`keepSections`): the save begins and completes
   * in one batch, the draft's sections and passages written again at the new revision, audited as the material's update.
   * The material's summary; null when nothing was saved.
   */
  async saveDetails(id: string, collection: string, input: DraftInput, file: string | null, revision: number): Promise<ManagedMaterial | null> {
    const save = newId()
    const statements = [...this.begin(id, collection, input, file, revision, save).statements, ...this.keptSections(id, save, input)]
    const results = await this.db.batch([...statements,
      this.db.prepare(`UPDATE materials SET revision = pending_revision, draft = pending, ${savedPending} WHERE organization_id = ? AND id = ? AND pending_save = ? RETURNING id`)
        .bind(this.scope.organization, id, save),
      this.audit({ action: 'material.updated', target: id }), ...this.staleRevisions(id)])
    return results[statements.length]!.results.length ? this.summary(id) : null
  }

  /**
   * The statements that begin save `save` of a material's draft (`save`) and drop what an unfinished save left; the one at
   * `begun` answers the save. A new material's row comes first, and beginning it again starts its save over.
   */
  private begin(id: string, collection: string, input: DraftInput, file: string | null, revision: number | null, save: string) {
    const details = JSON.stringify({ ...input, file: null })
    // ?3 the material, ?4 the collection, ?5 the file, ?6 the details without it, ?7 the save, ?8 when it began, ?9 the revision it was read at.
    const named = fileOfScope('?5', 'f.collection_id = ?4')
    const may = `${setsReadable('?6')} AND (?5 IS NULL OR ${named} IS NOT NULL)`
    const args = [id, collection, file, details] as const
    const created = revision === null ? [
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'material', c.id FROM collections c WHERE c.organization_id = ?1 AND c.id = ?4
        AND ${allowed('content.write', '?4')} AND ${may} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, ...args),
      this.db.prepare(`INSERT INTO materials (organization_id, id, collection_id, pending, pending_revision, pending_save, pending_at) SELECT ?, ?, ?, ?, 0, ?, ? WHERE changes() = 1`)
        .bind(this.scope.organization, id, collection, details, save, Date.now()),
    ] : []
    const begin = this.prepare(`UPDATE materials AS m SET pending = json_set(?6, '$.file', json(${named})), pending_save = ?7, pending_at = ?8,
        pending_revision = ${revision === null ? '0' : 'revision + 1'}
      WHERE m.organization_id = ?1 AND m.id = ?3 AND m.collection_id = ?4 AND ${revision === null ? 'm.draft IS NULL' : 'm.draft IS NOT NULL AND m.revision = ?9'}
        AND ${allowed('content.write', 'm.id')} AND ${may} RETURNING pending_revision AS revision, pending_save AS save`,
    ...args, save, Date.now(), ...revision === null ? [] : [revision])
    return { statements: [...created, begin, ...this.beganSave(id, save)], begun: created.length }
  }

  /**
   * Writes a batch of a collection material's save in progress; the last batch makes it the draft, audited as the
   * material's creation or update. What the batch wrote (`writeBatch`), with the material's summary once the draft is
   * saved; null when the material is out of reach.
   */
  async writeSections(id: string, batch: MaterialSectionBatch) {
    const pending = await this.prepare(`SELECT ${pendingFields} FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3 AND m.collection_id IS NOT NULL
      AND ${allowed('content.write', 'm.id')}`, id).first<PendingSave>()
    if (!pending) return null
    const saved = this.db.prepare(`UPDATE materials AS m SET revision = pending_revision, draft = pending, ${savedPending}
      WHERE m.organization_id = ?1 AND m.id = ?2 AND m.pending_save = ?3 AND ${completesSave('?4', '?5')} RETURNING id`)
      .bind(this.scope.organization, id, batch.save, batch.sections.length, batch.from + batch.sections.length)
    const audit = this.audit({ action: pending.creating ? 'material.created' : 'material.updated', target: id })
    const answer = batchAnswer<{ id: string }>(await this.writeBatch(id, pending, batch, this.sectionBatch(id, pending, batch, [saved, audit])), batch.last, 2)
    return typeof answer === 'object' && 'material' in answer ? { material: await this.summary(id) } : answer
  }

  /** Publishes a material's draft at `revision`, whose sections and searchable passages are written already; the revisions nothing holds then go. Null when nothing was published. */
  async publish(id: string, revision: number) {
    const [published] = await this.db.batch([
      this.prepare(`UPDATE materials SET publication = draft, published_revision = revision WHERE organization_id = ?1 AND id = ?3 AND collection_id IS NOT NULL AND draft IS NOT NULL AND revision = ?4
        AND published_revision IS NOT revision AND ${allowed('content.publish', '?3')} RETURNING id`, id, revision),
      this.audit({ action: 'material.published', target: id, detail: { revision } }), ...this.staleRevisions(id),
    ])
    return published!.results.length ? this.summary(id) : null
  }

  /** Withdraws a material learners could read; the revisions nothing holds then go. The material, or null when it is not theirs to read. */
  async withdraw(id: string) {
    await this.db.batch([
      this.prepare(`UPDATE materials SET publication = NULL, published_revision = NULL WHERE organization_id = ?1 AND id = ?3 AND collection_id IS NOT NULL AND published_revision IS NOT NULL
        AND ${allowed('content.publish', '?3')}`, id),
      this.audit({ action: 'material.withdrawn', target: id, detail: new AuditSql("(SELECT json_object('revision', revision) FROM materials WHERE organization_id = ?1 AND id = ?3)") }, { sql: 'changes() > 0', args: [id] }),
      ...this.staleRevisions(id),
    ])
    return this.summary(id)
  }
}
