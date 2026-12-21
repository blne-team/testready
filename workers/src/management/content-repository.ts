import { itemView, newId, pageLimits, previewItemKinds, type CollectionManagementPermission, type Question, type CollectionPreview, type ExamDraft, type ExamInput, type ExamSetChoice, type ExamSummary, type ManagedCollection, type PreviewChoice, type PreviewItemKind, type PreviewChoicePage, type SelectedPreviewChoice, type PreviewItem, type PracticeSetBatch, type PracticeSetPage, type PracticeSetSummary, type SavedExam, type ManagedMaterial, type MaterialBank, type MaterialDetails, type MaterialDraft, type MaterialSave, type MaterialSectionBatch, type WritableCollection } from '@testready/shared'
import { auditDetailSql } from '../platform/audit'
import { collectionStaffAccess, groupStaffAccess, siteStaffAccess } from '../platform/access-sql'
import { questionTerms, releasedTerms, searchTerms } from '../catalog/material-text'
import { afterCursor, cursorOf, sortCursorOf, type KeysetCursor, type SortCursor } from '../platform/request'
import { pageOf } from '../platform/http'
import { batchAnswer, beganSave, fileOfScope, keptSections, pendingFields, insertedSectionBatch, sectionBatch, staleRevisions, writeBatch, type PendingSave } from '../catalog/materials'
import { latestRelease } from '../catalog/repository'
import { examQuestionCount, examSections } from '../practice/exams'
import { groupsExist, StaffRepository, viewer } from './staff-repository'

type CollectionInput = Pick<ManagedCollection, 'title' | 'audience' | 'groupIds'>
type ExamRow = Omit<ExamSummary, 'title' | 'minutes' | 'passPercent'> & { draft: string }
type QuestionRow = { id: string; position: number; item: string; imageId: string | null; imageDescription: string | null }
export type CollectionRow = Omit<ManagedCollection, 'groupIds' | 'hasPublishedContent'> & { groupIds: string | null; hasPublishedContent: number }

/** A practice set draft `d` as the workspace lists it, with how many questions it holds. */
const practiceSetFields = `d.id, d.collection_id AS collectionId, d.title, d.exam_only AS examOnly, d.revision,
  d.published_revision AS publishedRevision,
  (SELECT COUNT(*) FROM practice_set_questions q WHERE q.practice_set_id = d.id) AS questionCount`
type PracticeSetRow = Omit<PracticeSetSummary, 'examOnly'> & { examOnly: number }
const practiceSetSummary = ({ examOnly, ...row }: PracticeSetRow): PracticeSetSummary => ({ ...row, examOnly: examOnly === 1 })
const materialFields = "id, collection_id AS collectionId, json_extract(draft, '$.title') AS title, revision, published_revision AS publishedRevision"
/** A collection can be published once it has a practice release, a published material or a published staff learning. */
const publishedContentExists = (collection: string) => `(EXISTS (SELECT 1 FROM catalog_releases WHERE collection_id = ${collection})
  OR EXISTS (SELECT 1 FROM materials WHERE collection_id = ${collection} AND published_revision IS NOT NULL)
  OR EXISTS (SELECT 1 FROM learnings WHERE collection_id = ${collection} AND owner_id IS NULL AND published_revision IS NOT NULL))`
/**
 * The collections `where` selects that the viewer (bound as the account and its session) may read, as the workspace lists
 * them: a collection's groups only when the viewer can see every one of them.
 */
export const collectionOrder = ['c.title COLLATE NOCASE', 'c.id']
export const managedCollections = (where: string) => `${viewer} SELECT c.id, c.title, c.audience, c.revision,
  ${publishedContentExists('c.id')} AS hasPublishedContent,
  CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'draft' END AS status,
  CASE WHEN NOT EXISTS (SELECT 1 FROM collection_groups cg WHERE cg.collection_id = c.id AND NOT ${groupStaffAccess('groups.read', 'cg.group_id')})
    THEN (SELECT json_group_array(group_id) FROM collection_groups WHERE collection_id = c.id) ELSE NULL END AS groupIds
  FROM collections c CROSS JOIN viewer actor
  WHERE ${collectionStaffAccess('content.read', 'c.id')} AND ${where}
  ORDER BY ${collectionOrder.join(', ')}`
export const managedCollection = (row: CollectionRow): ManagedCollection => ({
  ...row, groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds), hasPublishedContent: row.hasPublishedContent === 1,
})
const materialDraft = ({ draft, ...summary }: ManagedMaterial & { draft: string }): MaterialDraft =>
  ({ ...summary, ...JSON.parse(draft) as MaterialDetails })
const examDraft = ({ draft, ...summary }: ExamRow): SavedExam => ({ ...summary, ...JSON.parse(draft) as ExamInput })
const examFields = `collection_exams.id, collection_exams.collection_id AS collectionId, collection_exams.draft,
  collection_exams.revision, collection_exams.published_revision AS publishedRevision,
  ${examQuestionCount('collection_exams.draft', 'collection_exams.collection_id')} AS questionCount`
/** Whether every section of exam terms `terms` draws from a released practice set of collection `collection`. */
const sectionsReleased = (terms: string, collection: string) =>
  `(SELECT COUNT(*) FROM ${examSections(terms, collection)}) = json_array_length(${terms}, '$.sections')`
/**
 * Whether a preview item of kind `kind` and id `id` (SQL expressions) is content of collection `collection`: a practice set
 * by slug (one learners practise, not an exam-only set), an exam, a material, or a module of a staff learning.
 */
const previewTarget = (kind: string, id: string, collection: string) => `CASE ${kind}
  WHEN 'practice_set' THEN EXISTS (SELECT 1 FROM practice_set_drafts target WHERE target.id = ${id} AND target.collection_id = ${collection}
    AND target.exam_only = 0)
  WHEN 'exam' THEN EXISTS (SELECT 1 FROM collection_exams target WHERE target.id = ${id} AND target.collection_id = ${collection})
  WHEN 'material' THEN EXISTS (SELECT 1 FROM materials target WHERE target.id = ${id} AND target.collection_id = ${collection} AND target.draft IS NOT NULL)
  WHEN 'module' THEN EXISTS (SELECT 1 FROM learning_modules target JOIN learnings staff ON staff.id = target.learning_id
    WHERE target.id = ${id} AND staff.collection_id = ${collection} AND staff.owner_id IS NULL)
  ELSE 0 END`
/** Collection `c`'s preview as the viewer (`actor`) reads it: its groups only when the viewer can see every one of them. */
const previewFields = `CASE WHEN NOT EXISTS (SELECT 1 FROM collection_preview_groups pg WHERE pg.collection_id = c.id
    AND NOT ${groupStaffAccess('groups.read', 'pg.group_id')})
  THEN (SELECT json_group_array(group_id ORDER BY group_id) FROM collection_preview_groups WHERE collection_id = c.id) ELSE NULL END AS groupIds,
  (SELECT json_group_array(json_object('kind', item.kind, 'id', item.item_id) ORDER BY item.kind, item.item_id) FROM collection_preview_items item
    WHERE item.collection_id = c.id AND ${previewTarget('item.kind', 'item.item_id', 'c.id')}) AS items, c.paid_note AS paidNote`
type PreviewRow = { groupIds: string | null; items: string; paidNote: string }
const collectionPreview = (row: PreviewRow): CollectionPreview => ({
  groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds) as string[], items: JSON.parse(row.items) as PreviewItem[], paidNote: row.paidNote,
})
type ChoiceRow = Omit<PreviewChoice, 'published'> & { published: number }
const previewChoice = ({ published, ...choice }: ChoiceRow): PreviewChoice => ({ ...choice, published: published === 1 })
const choiceSources = {
  practice_set: { from: 'practice_set_drafts item', collection: 'item.collection_id', title: 'item.title', scope: 'item.exam_only = 0' },
  exam: { from: 'collection_exams item', collection: 'item.collection_id', title: "json_extract(item.draft, '$.title')", scope: '1' },
  material: { from: 'materials item', collection: 'item.collection_id', title: "json_extract(item.draft, '$.title')", scope: 'item.draft IS NOT NULL' },
  module: { from: 'learning_modules item JOIN learnings g ON g.id = item.learning_id', collection: 'g.collection_id',
    title: "json_extract(item.draft, '$.title')", scope: 'g.owner_id IS NULL' },
} satisfies Record<PreviewItemKind, { from: string; collection: string; title: string; scope: string }>

const choiceFields = (title: string) => `item.id AS id, ${title} AS title, item.published_revision IS NOT NULL AS published`

/** Whether the actor may read every practice set that material draft `draft` (a SQL expression) cites as a question bank. */
const banksReadable = (draft: string) => `NOT EXISTS (SELECT 1 FROM json_each(${draft}, '$.bankSlugs') bank
  WHERE NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.slug = bank.value AND ${collectionStaffAccess('content.read', 'r.collection_id')}))`

/** Content in the manager workspace: collections and their previews, practice-set drafts, materials, and exams. */
export class ContentRepository extends StaffRepository {
  /** The collections whose content the account may write, by title, for a page that saves content into one (Generate). */
  async writableCollections(): Promise<WritableCollection[]> {
    const { results } = await this.db.prepare(`${viewer} SELECT c.id, c.title FROM collections c CROSS JOIN viewer actor
      WHERE ${collectionStaffAccess('content.write', 'c.id')} ORDER BY c.title COLLATE NOCASE, c.id`)
      .bind(this.actor, await this.session).all<WritableCollection>()
    return results
  }

  /** Creates a collection or saves it at `revision`; the collection as the workspace lists it, or null. */
  async saveCollection(id: string, input: CollectionInput, revision: number | null): Promise<ManagedCollection | null> {
    const token = newId()
    const groups = JSON.stringify(input.groupIds)
    const canEditAudience = revision === null ? siteStaffAccess('content.audience.write') : collectionStaffAccess('content.audience.write', 'collections.id')
    const visible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const oldVisible = `NOT EXISTS (SELECT 1 FROM collection_groups existing
      WHERE existing.collection_id = collections.id AND NOT ${visible('existing.group_id')})`
    const newVisible = `NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT ${visible('incoming.value')})`
    const unchanged = `(audience = ? AND (? IS NULL OR (
      (SELECT COUNT(*) FROM collection_groups WHERE collection_id = collections.id) = ? AND
      NOT EXISTS (SELECT 1 FROM collection_groups WHERE collection_id = collections.id
        AND group_id NOT IN (SELECT value FROM json_each(?))))))`
    const access = revision === null
      ? await this.accessFor('content.write', `(? = 'signed_in' OR (${canEditAudience} AND ${newVisible}))`)
      : await this.accessFor('content.write', `((? IS NULL AND audience = ?) OR (? IS NOT NULL AND ${oldVisible} AND
          (${unchanged} OR (${canEditAudience} AND ${newVisible}))))`, 'collections.id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO collections (id, title, audience, write_token)
          SELECT ?, ?, ?, ? WHERE ${groupsExist} AND ${access.sql}
          ON CONFLICT DO NOTHING`)
        .bind(id, input.title, input.audience, token, groups, input.groupIds?.length ?? 0, ...access.args, input.audience, groups)
      : this.db.prepare(`UPDATE collections SET title = ?, audience = ?, write_token = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND (? IS NULL OR ${groupsExist})
            AND ${access.sql}`)
        .bind(input.title, input.audience, token, id, revision, input.groupIds === null ? null : groups,
          groups, input.groupIds?.length ?? 0, ...access.args,
          input.groupIds === null ? null : groups, input.audience, input.groupIds === null ? null : groups,
          input.audience, input.groupIds === null ? null : groups, input.groupIds?.length ?? 0, groups, groups)
    const [updated, , , , collection] = await this.db.batch([
      statement,
      await this.audit({ action: revision === null ? 'collection.created' : 'collection.updated', target: id,
        detail: auditDetailSql<'collection.updated'>({
          audience: 'c.audience',
          addedGroupIds: `(SELECT json_group_array(value) FROM json_each(?1) incoming
            WHERE NOT EXISTS (SELECT 1 FROM collection_groups old WHERE old.collection_id = c.id AND old.group_id = incoming.value))`,
          removedGroupIds: `(SELECT json_group_array(group_id) FROM collection_groups old WHERE old.collection_id = c.id AND ?1 IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM json_each(?1) incoming WHERE incoming.value = old.group_id))`,
        }) },
      { from: 'collections c', sql: 'c.id = ?2 AND c.write_token = ?3', args: [input.groupIds === null ? null : groups, id, token] }),
      this.db.prepare(`DELETE FROM collection_groups WHERE collection_id = ? AND ? IS NOT NULL AND EXISTS
        (SELECT 1 FROM collections WHERE id = ? AND write_token = ?)`).bind(id, input.groupIds === null ? null : groups, id, token),
      this.db.prepare(`INSERT INTO collection_groups (collection_id, group_id)
        SELECT c.id, j.value FROM collections c, json_each(?) j WHERE c.id = ? AND c.write_token = ? AND ? IS NOT NULL`)
        .bind(groups, id, token, input.groupIds === null ? null : groups),
      this.db.prepare(managedCollections('c.id = ? AND c.write_token = ?')).bind(this.actor, await this.session, id, token),
    ])
    const saved = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    return saved ? managedCollection(saved) : null
  }

  /** The saved preview and the labels of the bounded set of items already selected. */
  async collectionPreview(id: string): Promise<{ preview: CollectionPreview; selected: SelectedPreviewChoice[] } | null> {
    const args = await this.args()
    const selected = previewItemKinds.map(kind => {
      const { from, collection, title, scope } = choiceSources[kind]
      return `SELECT '${kind}' AS kind, ${choiceFields(title)} FROM authorized
        JOIN collection_preview_items chosen ON chosen.collection_id = authorized.id AND chosen.kind = '${kind}'
        JOIN ${from}
        WHERE item.id = chosen.item_id AND ${collection} = authorized.id AND ${scope}`
    }).join(' UNION ALL ')
    const [preview, labels] = await this.db.batch([
      this.db.prepare(`${viewer} SELECT ${previewFields} FROM collections c CROSS JOIN viewer actor
        WHERE c.id = ? AND ${collectionStaffAccess('content.read', 'c.id')}`).bind(...args, id),
      this.db.prepare(`${viewer}, authorized AS (SELECT c.id FROM collections c CROSS JOIN viewer actor
        WHERE c.id = ? AND ${collectionStaffAccess('content.read', 'c.id')}) ${selected} ORDER BY kind, title, id`).bind(...args, id),
    ])
    const row = preview.results[0] as PreviewRow | undefined
    if (!row) return null
    return { preview: collectionPreview(row), selected: (labels.results as (ChoiceRow & Pick<SelectedPreviewChoice, 'kind'>)[])
      .map(row => ({ ...previewChoice(row), kind: row.kind })) }
  }

  /** A page of one kind of choice. Modules are read only from the selected staff learning. */
  async previewChoicePage(id: string, kind: PreviewItemKind, learningId: string | null, cursor: SortCursor | null): Promise<PreviewChoicePage> {
    const source = choiceSources[kind]
    const sort = kind === 'module' ? "json_extract(item.draft, '$.position')" : `${source.title} COLLATE NOCASE`
    const order = [sort, 'item.id']
    const after = afterCursor(order, cursor)
    const size = pageLimits.collectionPreviewChoices
    const { results } = await this.db.prepare(`${viewer} SELECT ${choiceFields(source.title)}, ${sort} AS sortValue FROM ${source.from} CROSS JOIN viewer actor
      WHERE ${source.collection} = ? AND ${source.scope} AND ${collectionStaffAccess('content.read', source.collection)}
      ${kind === 'module' ? 'AND g.id = ?' : ''} AND ${after.sql} ORDER BY ${order.join(', ')} LIMIT ${size + 1}`)
      .bind(...await this.args(), id, ...(kind === 'module' ? [learningId] : []), ...after.args).all<ChoiceRow & { sortValue: string | number }>()
    const { page, last } = pageOf(results, size)
    return { choices: page.map(({ sortValue: _sortValue, ...choice }) => previewChoice(choice)), nextCursor: last ? sortCursorOf(last.sortValue, last.id) : null }
  }

  /**
   * Replaces a collection's preview groups and items, and its note on paid content, at the collection's `revision`, for staff who edit its audience and
   * can see every group of the current and the requested preview; every item must be content of the collection. The
   * collection as the workspace lists it with its preview, or null.
   */
  async saveCollectionPreview(id: string, input: { groupIds: string[]; items: PreviewItem[]; paidNote: string }, revision: number) {
    const token = newId()
    const groups = JSON.stringify(input.groupIds)
    const items = JSON.stringify(input.items)
    const visible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const access = await this.accessFor('content.audience.write', `NOT EXISTS (SELECT 1 FROM collection_preview_groups existing
        WHERE existing.collection_id = collections.id AND NOT ${visible('existing.group_id')})
      AND NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT ${visible('incoming.value')})`, 'collections.id')
    const saved = 'EXISTS (SELECT 1 FROM collections WHERE id = ? AND write_token = ?)'
    const incomingItem = (field: 'kind' | 'id') => `json_extract(incoming.value, '$.${field}')`
    const [updated, , , , , , collection, preview] = await this.db.batch([
      this.db.prepare(`UPDATE collections SET write_token = ?, paid_note = ?, revision = revision + 1
        WHERE id = ? AND revision = ? AND ${groupsExist}
          AND NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT (${previewTarget(incomingItem('kind'), incomingItem('id'), 'collections.id')}))
          AND ${access.sql}`)
        .bind(token, input.paidNote, id, revision, groups, input.groupIds.length, items, ...access.args, groups),
      await this.audit({ action: 'collection.preview_updated', target: id, detail: auditDetailSql<'collection.preview_updated'>({
        addedGroupIds: `json((SELECT json_group_array(incoming.value) FROM json_each(?1) incoming WHERE NOT EXISTS
          (SELECT 1 FROM collection_preview_groups old WHERE old.collection_id = c.id AND old.group_id = incoming.value)))`,
        removedGroupIds: `json((SELECT json_group_array(old.group_id) FROM collection_preview_groups old WHERE old.collection_id = c.id
          AND NOT EXISTS (SELECT 1 FROM json_each(?1) incoming WHERE incoming.value = old.group_id)))`,
        addedItems: `json((SELECT json_group_array(json_object('kind', ${incomingItem('kind')}, 'id', ${incomingItem('id')})) FROM json_each(?4) incoming
          WHERE NOT EXISTS (SELECT 1 FROM collection_preview_items old WHERE old.collection_id = c.id
            AND (old.kind, old.item_id) = (${incomingItem('kind')}, ${incomingItem('id')}))))`,
        removedItems: `json((SELECT json_group_array(json_object('kind', old.kind, 'id', old.item_id)) FROM collection_preview_items old
          WHERE old.collection_id = c.id AND NOT EXISTS (SELECT 1 FROM json_each(?4) incoming
            WHERE (${incomingItem('kind')}, ${incomingItem('id')}) = (old.kind, old.item_id))))`,
      }) }, { from: 'collections c', sql: 'c.id = ?2 AND c.write_token = ?3', args: [groups, id, token, items] }),
      this.db.prepare(`DELETE FROM collection_preview_groups WHERE collection_id = ? AND ${saved}`).bind(id, id, token),
      this.db.prepare(`DELETE FROM collection_preview_items WHERE collection_id = ? AND ${saved}`).bind(id, id, token),
      this.db.prepare(`INSERT INTO collection_preview_groups (collection_id, group_id)
        SELECT c.id, j.value FROM collections c, json_each(?) j WHERE c.id = ? AND c.write_token = ?`).bind(groups, id, token),
      this.db.prepare(`INSERT INTO collection_preview_items (collection_id, kind, item_id)
        SELECT c.id, json_extract(j.value, '$.kind'), json_extract(j.value, '$.id') FROM collections c, json_each(?) j
        WHERE c.id = ? AND c.write_token = ?`).bind(items, id, token),
      this.db.prepare(managedCollections('c.id = ? AND c.write_token = ?')).bind(this.actor, await this.session, id, token),
      this.db.prepare(`${viewer} SELECT ${previewFields} FROM collections c CROSS JOIN viewer actor WHERE c.id = ? AND c.write_token = ?`)
        .bind(this.actor, await this.session, id, token),
    ])
    const savedCollection = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    const savedPreview = preview!.results[0] as PreviewRow | undefined
    return savedCollection && savedPreview ? { collection: managedCollection(savedCollection), preview: collectionPreview(savedPreview) } : null
  }

  /** Publishes or archives a collection at `revision`; the collection as the workspace lists it, or null. */
  async collectionStatus(id: string, revision: number, published: boolean): Promise<ManagedCollection | null> {
    const now = Date.now()
    const access = await this.accessFor('content.publish', '1', 'collections.id')
    const statement = published
      ? this.db.prepare(`UPDATE collections SET published_at = COALESCE(published_at, ?), archived_at = NULL, revision = revision + 1
          WHERE id = ? AND revision = ? AND (published_at IS NULL OR archived_at IS NOT NULL)
          AND ${publishedContentExists('collections.id')}
          AND ${access.sql}`).bind(now, id, revision, ...access.args)
      : this.db.prepare(`UPDATE collections SET archived_at = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND published_at IS NOT NULL AND archived_at IS NULL AND ${access.sql}`).bind(now, id, revision, ...access.args)
    const [updated, , collection] = await this.db.batch([
      statement,
      await this.audit({ action: published ? 'collection.published' : 'collection.archived', target: id }),
      this.db.prepare(managedCollections('c.id = ?')).bind(this.actor, await this.session, id),
    ])
    const saved = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    return saved ? managedCollection(saved) : null
  }

  async drafts(collectionId: string): Promise<PracticeSetSummary[]> {
    const access = await this.accessFor('content.read', '1', 'd.collection_id')
    const { results } = await this.db.prepare(`SELECT ${practiceSetFields} FROM practice_set_drafts d
      WHERE d.collection_id = ? AND ${access.sql} ORDER BY d.title COLLATE NOCASE, d.id`)
      .bind(collectionId, ...access.args).all<PracticeSetRow>()
    return results.map(practiceSetSummary)
  }

  /**
   * A practice set's draft and the page of its questions, in order, after `cursor` (a question's position and id), or
   * null: at most `pageLimits.practiceSetQuestions`, fewer once the page holds `pageLimits.practiceSetBytes` of them.
   */
  async draft(id: string, cursor: KeysetCursor | null): Promise<PracticeSetPage | null> {
    const access = await this.accessFor('content.read', '1', 'd.collection_id')
    const { practiceSetQuestions: size, practiceSetBytes: bytes } = pageLimits
    // Each row says the bytes of the items before it on the page (`before`) and how many rows follow the cursor (`total`).
    const [summary, rows] = await this.db.batch<PracticeSetRow | QuestionRow & { total: number }>([
      this.db.prepare(`SELECT ${practiceSetFields} FROM practice_set_drafts d WHERE d.id = ? AND ${access.sql}`).bind(id, ...access.args),
      this.db.prepare(`SELECT id, position, item, imageId, imageDescription, total FROM (
          SELECT q.id, q.position, q.item, q.image_id AS imageId, q.image_description AS imageDescription, COUNT(*) OVER () AS total,
            SUM(length(CAST(q.item AS BLOB))) OVER (ORDER BY q.position, q.id) - length(CAST(q.item AS BLOB)) AS before
          FROM practice_set_questions q JOIN practice_set_drafts d ON d.id = q.practice_set_id
          WHERE d.id = ? AND ${access.sql} AND (? IS NULL OR (q.position, q.id) > (?, ?)) ORDER BY q.position, q.id LIMIT ?)
        WHERE before < ? ORDER BY position, id`)
        .bind(id, ...access.args, cursor?.time ?? null, cursor?.time ?? null, cursor?.id ?? null, size, bytes),
    ])
    const row = summary!.results[0] as PracticeSetRow | undefined
    if (!row) return null
    const practiceSet = practiceSetSummary(row)
    const page = rows!.results as (QuestionRow & { total: number })[]
    const last = page.length && page[0]!.total > page.length ? page.at(-1) : undefined
    const questions = page.map(({ id: questionId, item, imageId, imageDescription }): Question => ({
      id: questionId, item: JSON.parse(item), ...imageId !== null && { image: { id: imageId, description: imageDescription! } },
    }))
    return { practiceSet, questions, nextCursor: last ? cursorOf(last.position, last.id) : null }
  }

  /**
   * Saves one request of a practice set's save (`PracticeSetBatch`): creates the draft (`revision` null) or advances it
   * from `revision`, with its title and whether it is for exams only, and applies the request's changes to its question
   * rows, keeping each question's view and search terms. Every image a question names must be uploaded to the draft's collection. The draft as saved, or null.
   */
  async saveDraft(id: string, { collectionId, title, examOnly, revision, questions, moved, removed }: PracticeSetBatch): Promise<PracticeSetSummary | null> {
    const token = newId()
    const rows = JSON.stringify(questions.map(({ id: questionId, position, item, image }) => {
      const view = itemView(item)
      return { id: questionId, position, item, view, terms: questionTerms(view), imageId: image?.id ?? null, imageDescription: image?.description ?? null }
    }))
    const access = await this.accessFor('content.write', '1', revision === null ? 'collections.id' : 'practice_set_drafts.collection_id')
    // ?1 the question rows, ?2 the draft, ?3 its title, ?4 this request's write token, ?5 its collection, ?6 whether it is
    // for exams only, ?7 the revision.
    const imagesUploaded = (collection: string) => `NOT EXISTS (SELECT 1 FROM json_each(?1) j
      WHERE json_extract(j.value, '$.imageId') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM question_images i
        WHERE i.id = json_extract(j.value, '$.imageId') AND i.collection_id = ${collection}))`
    const write = revision === null
      ? this.db.prepare(`INSERT INTO practice_set_drafts (id, collection_id, title, exam_only, write_token)
          SELECT ?2, id, ?3, ?6, ?4 FROM collections WHERE id = ?5 AND ${imagesUploaded('collections.id')} AND ${access.sql}
          ON CONFLICT DO NOTHING`).bind(rows, id, title, token, collectionId, Number(examOnly), ...access.args)
      : this.db.prepare(`UPDATE practice_set_drafts SET title = ?3, exam_only = ?6, write_token = ?4, revision = revision + 1
          WHERE id = ?2 AND collection_id = ?5 AND revision = ?7 AND ${imagesUploaded('practice_set_drafts.collection_id')} AND ${access.sql}`)
        .bind(rows, id, title, token, collectionId, Number(examOnly), revision, ...access.args)
    // ?1 the draft and ?2 the write token: the draft's own write in this batch succeeded.
    const written = 'EXISTS (SELECT 1 FROM practice_set_drafts WHERE id = ?1 AND write_token = ?2)'
    const [, , , , , summary] = await this.db.batch<PracticeSetRow>([
      write,
      await this.audit({ action: revision === null ? 'practice_set.created' : 'practice_set.updated', target: id },
        { sql: 'EXISTS (SELECT 1 FROM practice_set_drafts WHERE id = ? AND write_token = ?)', args: [id, token] }),
      this.db.prepare(`INSERT INTO practice_set_questions (practice_set_id, id, position, item, view, terms, image_id, image_description)
        SELECT ?1, json_extract(j.value, '$.id'), json_extract(j.value, '$.position'), json_extract(j.value, '$.item'),
          json_extract(j.value, '$.view'), json_extract(j.value, '$.terms'), json_extract(j.value, '$.imageId'),
          json_extract(j.value, '$.imageDescription')
        FROM json_each(?3) j WHERE ${written}
        ON CONFLICT (practice_set_id, id) DO UPDATE SET position = excluded.position, item = excluded.item, view = excluded.view,
          terms = excluded.terms, image_id = excluded.image_id, image_description = excluded.image_description`).bind(id, token, rows),
      this.db.prepare(`UPDATE practice_set_questions SET position = json_extract(j.value, '$.position') FROM json_each(?3) j
        WHERE practice_set_questions.practice_set_id = ?1 AND practice_set_questions.id = json_extract(j.value, '$.id') AND ${written}`)
        .bind(id, token, JSON.stringify(moved)),
      this.db.prepare(`DELETE FROM practice_set_questions WHERE practice_set_id = ?1 AND id IN (SELECT value FROM json_each(?3)) AND ${written}`)
        .bind(id, token, JSON.stringify(removed)),
      this.db.prepare(`SELECT ${practiceSetFields} FROM practice_set_drafts d WHERE d.id = ? AND d.write_token = ?`).bind(id, token),
    ])
    const saved = summary!.results[0]
    return saved ? practiceSetSummary(saved) : null
  }

  /**
   * Publishes a practice set's draft at `revision`, which holds a question, as its next release: copies each question's
   * view for learners with its search terms, after the set's title, and its whole item as its answer key, and keeps
   * whether the set is for exams only; the draft's summary, or null.
   */
  async publishDraft(id: string, revision: number): Promise<PracticeSetSummary | null> {
    const token = newId()
    const access = await this.accessFor('content.publish', '1', 'd.collection_id')
    // The draft at `revision` never changes, so the title read here is the one the batch publishes.
    const title = await this.db.prepare('SELECT title FROM practice_set_drafts WHERE id = ? AND revision = ?').bind(id, revision).first<string>('title')
    const released = 'FROM catalog_releases r JOIN practice_set_questions q ON q.practice_set_id = r.slug WHERE r.publication_id = ?'
    const [published, , , , , summary] = await this.db.batch<PracticeSetRow>([
      this.db.prepare(`INSERT INTO catalog_releases (collection_id, slug, version, title, exam_only, publication_id)
        SELECT d.collection_id, d.id,
          COALESCE((SELECT MAX(r.version) FROM catalog_releases r WHERE r.slug = d.id), 0) + 1,
          d.title, d.exam_only, ? FROM practice_set_drafts d WHERE d.id = ? AND d.revision = ? AND d.published_revision IS NOT d.revision
          AND EXISTS (SELECT 1 FROM practice_set_questions q WHERE q.practice_set_id = d.id) AND ${access.sql}`)
        .bind(token, id, revision, ...access.args),
      await this.audit({ action: 'practice_set.published', target: id, detail: { revision } }),
      this.db.prepare(`INSERT INTO catalog_questions (release_id, id, position, item, image_id, image_description, terms)
        SELECT r.id, q.id, ROW_NUMBER() OVER (ORDER BY q.position, q.id) - 1, q.view, q.image_id, q.image_description,
          ${releasedTerms('?', 'q.terms')} ${released}`).bind(searchTerms(title ?? ''), token),
      this.db.prepare(`INSERT INTO catalog_answer_keys (release_id, question_id, item) SELECT r.id, q.id, q.item ${released}`).bind(token),
      this.db.prepare(`UPDATE practice_set_drafts SET published_revision = revision WHERE id = ? AND EXISTS
        (SELECT 1 FROM catalog_releases WHERE publication_id = ?)`).bind(id, token),
      this.db.prepare(`SELECT ${practiceSetFields} FROM practice_set_drafts d WHERE d.id = ? AND EXISTS
        (SELECT 1 FROM catalog_releases WHERE publication_id = ?)`).bind(id, token),
    ])
    const saved = published!.meta.changes === 1 ? summary!.results[0] : undefined
    return saved ? practiceSetSummary(saved) : null
  }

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

  /** A collection's exams, and the released practice sets of the collection they can draw from, exam-only sets among them. */
  async exams(collectionId: string): Promise<{ exams: ExamSummary[]; sets: ExamSetChoice[] }> {
    const access = await this.accessFor('content.read', '1', 'collection_exams.collection_id')
    const setsAccess = await this.accessFor('content.read', '1', 'r.collection_id')
    type SetRow = Omit<ExamSetChoice, 'examOnly'> & { examOnly: number }
    const [exams, sets] = await this.db.batch<ExamRow | SetRow>([
      this.db.prepare(`SELECT ${examFields} FROM collection_exams WHERE collection_exams.collection_id = ? AND ${access.sql}
        ORDER BY json_extract(collection_exams.draft, '$.title') COLLATE NOCASE, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT r.slug, r.title, (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount,
          r.exam_only AS examOnly
        FROM catalog_releases r WHERE r.collection_id = ? AND ${latestRelease('r')} AND ${setsAccess.sql}
        ORDER BY r.title COLLATE NOCASE, r.slug`).bind(collectionId, ...setsAccess.args),
    ])
    return {
      exams: (exams.results as ExamRow[]).map(({ draft, ...row }) => {
        const { title, minutes, passPercent } = JSON.parse(draft) as ExamInput
        return { ...row, title, minutes, passPercent }
      }),
      sets: (sets.results as SetRow[]).map(({ examOnly, ...set }) => ({ ...set, examOnly: examOnly === 1 })),
    }
  }

  async exam(id: string): Promise<ExamDraft | null> {
    const access = await this.accessFor('content.read', '1', 'collection_exams.collection_id')
    const row = await this.db.prepare(`SELECT ${examFields} FROM collection_exams WHERE collection_exams.id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<ExamRow>()
    if (!row) return null
    const { questionCount: _count, ...exam } = examDraft(row)
    return exam
  }

  /**
   * Creates an exam or saves its draft at `revision`, when every section draws from a released practice set of its
   * collection; the exam as saved, or null.
   */
  async saveExam(id: string, collectionId: string, input: ExamInput, revision: number | null): Promise<SavedExam | null> {
    const draft = JSON.stringify(input)
    const access = await this.accessFor('content.write', '1', revision === null ? 'collections.id' : 'collection_exams.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO collection_exams (id, collection_id, draft)
          SELECT ?1, id, ?2 FROM collections WHERE id = ?3 AND ${sectionsReleased('?2', 'collections.id')} AND ${access.sql}
          ON CONFLICT DO NOTHING RETURNING ${examFields}`)
      : this.db.prepare(`UPDATE collection_exams SET draft = ?2, revision = revision + 1
          WHERE id = ?1 AND collection_id = ?3 AND revision = ?4 AND ${sectionsReleased('?2', 'collection_exams.collection_id')}
            AND ${access.sql} RETURNING ${examFields}`)
    const args = revision === null ? [id, draft, collectionId] : [id, draft, collectionId, revision]
    const saved = await this.saved<ExamRow, 'exam.created' | 'exam.updated'>(statement.bind(...args, ...access.args),
      { action: revision === null ? 'exam.created' : 'exam.updated', target: id })
    return saved && examDraft(saved)
  }

  /**
   * Publishes an exam's draft at `revision` for learners to take, or withdraws it; attempts under way keep their terms.
   * The exam's summary, or null.
   */
  async publishExam(id: string, revision: number, withdraw: boolean): Promise<ExamSummary | null> {
    const access = await this.accessFor('content.publish', '1', 'collection_exams.collection_id')
    const statement = withdraw
      ? this.db.prepare(`UPDATE collection_exams SET publication = NULL, published_revision = NULL
          WHERE id = ?1 AND revision = ?2 AND published_revision IS NOT NULL AND ${access.sql} RETURNING ${examFields}`)
      : this.db.prepare(`UPDATE collection_exams SET publication = draft, published_revision = revision
          WHERE id = ?1 AND revision = ?2 AND published_revision IS NOT revision
            AND ${sectionsReleased('collection_exams.draft', 'collection_exams.collection_id')} AND ${access.sql} RETURNING ${examFields}`)
    const saved = await this.saved<ExamRow, 'exam.withdrawn' | 'exam.published'>(statement.bind(id, revision, ...access.args),
      { action: withdraw ? 'exam.withdrawn' : 'exam.published', target: id, detail: { revision } })
    if (!saved) return null
    const { sections: _sections, ...summary } = examDraft(saved)
    return summary
  }
}
