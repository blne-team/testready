import {
  browserView, pageLimits, materialViewOf, newId, type LearningOperation, type MaterialDetails, type MaterialFile,
  type MaterialRead, type MaterialReference, type MaterialSave, type MaterialSection, type MaterialSectionBatch, type MaterialTextFormat,
  type OwnMaterial,
} from '@testready/shared'
import { collectionStaffAccess, learningAccess, liveAccount, materialAccess, type ContentReach } from '../platform/access-sql'
import { bytePage, bytePageOf, type RequestContext } from '../platform/http'
import { learningFrom, ownWorkLearning, readableLearning } from '../platform/learning-visibility'
import { AccountRepository, notFound } from '../platform/request'
import { quotaUse, textStorageOf, textStorageRoom, type TextUse } from '../platform/quotas'
import { claimWindowStart, serveStoredObject } from '../platform/stored-objects'
import { materialPassages } from './material-text'

/**
 * The one store of materials (design/learning.md §8), for both scopes: a collection's materials, which staff edit as drafts
 * and publish (the manager workspace writes them), and a learner's own materials in a learning, added once and private to
 * them. Every reader reads a material's publication through the same SQL: its section rows (`sectionRows` with
 * `referencedSection`, or `Materials.read`), its passages and full-text index, its original, and the one citation rule
 * (`citableMaterial`). Every writer saves a revision the same way: its details first, which start a save
 * (`MaterialSave`), then its sections in batches (`sectionBatch`, `writeBatch`), the last of which completes the revision.
 */

/** The publication's searchable passages `s` of material `m`. */
export const passageJoin = 'JOIN material_passages s ON s.material_id = m.id AND s.revision = m.published_revision'
/** Full-text search over the passages `s`; add `material_search MATCH ?` and rank by `bm25(material_search)`. */
export const passageSearchJoin = 'JOIN material_search ON material_search.rowid = s.rowid'
/** The fields of a passage `s` of material `m` as the tutor reads and cites it. */
export const passageFields = `m.id AS materialId, m.published_revision AS revision, s.position, s.section_id AS sectionId, s.locator, s.body,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition`
/** The rows of material sections, as `section`, which `referencedSection` picks. */
export const sectionRows = 'material_sections section'
/** The `section` row (`sectionRows`) of material `m`'s publication that a reference (a `json_each` row `ref`) names, at its revision. */
export const referencedSection = (ref: string) => `m.id = json_extract(${ref}.value, '$.materialId')
  AND m.published_revision = json_extract(${ref}.value, '$.revision')
  AND section.material_id = m.id AND section.revision = m.published_revision AND section.id = json_extract(${ref}.value, '$.sectionId')`
/** A reference (a `json_each` row `ref`) names material `m` at its published revision. */
export const referenceMatch = (ref: string) => `json_extract(${ref}.value, '$.materialId') = m.id
  AND json_extract(${ref}.value, '$.revision') = m.published_revision`
/** A reference (a `json_each` row `ref`) names the passage `s`'s section. */
export const sectionMatch = (ref: string) => `json_extract(${ref}.value, '$.sectionId') = s.section_id`

/**
 * Where a citation may come from, which decides what it may cite. `operation` is the learner operation the citing place
 * needs, reaching collections through `reach`. A collection material is cited only at a section of `references` (null
 * admits any section), and when no references apply, only when it supports practice set `bank` (null for any); a
 * learner's own material only in learning `learningId` (null admits none).
 */
export interface CitationScope {
  operation: LearningOperation
  reach: ContentReach
  references: MaterialReference[] | null
  bank: string | null
  learningId: string | null
}

/**
 * SQL: the publication of material `m` is one the learner ?1, signed in with session ?2, may cite within a scope whose
 * bank, references and learning are bound as `bank`, `references` (a JSON array; null for any) and `learning`: every
 * reader of citations applies this one rule, the tutor that cites and the citation route that opens them.
 */
export const citableMaterial = (scope: Pick<CitationScope, 'operation' | 'reach'>, bank: string, references: string, learning: string) =>
  `m.published_revision IS NOT NULL AND ${liveAccount('?1', learningAccess(scope.operation), '?2')}
  AND ${materialAccess('m', '?1', scope.reach, learning)}
  AND (m.user_id IS NOT NULL OR ((${references} IS NULL OR EXISTS (SELECT 1 FROM json_each(${references}) ref WHERE ${referenceMatch('ref')}))
    AND (${bank} IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.bankSlugs') bank WHERE bank.value = ${bank}))))`

/** The section a citation names, with its material's details, as `POST /tools/citations` answers it. */
export interface CitedRow {
  title: string
  edition: string
  locator: string
  text: string
  format: MaterialTextFormat
  sourceUrl: string
  own: number
}

/** The cited section `reference`, when the learner may still read it within the citing `scope`. */
export function citedSection(db: D1Database, actor: string, sessionDigest: string, scope: CitationScope, reference: MaterialReference) {
  return db.prepare(`SELECT json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
      json_extract(m.publication, '$.sourceUrl') AS sourceUrl, section.locator, section.text, section.format, m.user_id IS NOT NULL AS own
    FROM json_each(?3) ref JOIN materials m JOIN ${sectionRows} ON ${referencedSection('ref')}
    WHERE ${citableMaterial(scope, '?4', '?5', '?6')}
      AND (?5 IS NULL OR m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(?5) cited WHERE ${referencedSection('cited')}))`)
    .bind(actor, sessionDigest, JSON.stringify([reference]), scope.bank, scope.references ? JSON.stringify(scope.references) : null, scope.learningId)
    .first<CitedRow>()
}

type SectionRow = { id: string; locator: string; text: string; format: MaterialTextFormat; page: number | null; start: number | null }
const sectionOf = ({ id, locator, text, format, page, start }: SectionRow): MaterialSection =>
  ({ id, locator, text, format, ...(page !== null && { page }), ...(start !== null && { start }) })

const sectionTables = ['material_sections', 'material_passages'] as const

/**
 * Statements that delete the section rows and passages of material `id`'s revisions nothing holds any more: not its
 * draft, its publication or its save in progress. A save that completes, a publication and a withdrawal run them.
 */
export const staleRevisions = (db: D1Database, id: string) => sectionTables.map(table =>
  db.prepare(`DELETE FROM ${table} WHERE material_id = ?1 AND NOT EXISTS (SELECT 1 FROM materials m WHERE m.id = ?1
    AND ((${table}.revision = m.revision AND m.draft IS NOT NULL) OR ${table}.revision IS m.published_revision
      OR ${table}.revision IS m.pending_revision))`).bind(id))

/**
 * Statements that run after a save `save` of material `id` begins: they drop the rows an earlier, unfinished save left at
 * its revision, which the new save writes again.
 */
export const beganSave = (db: D1Database, id: string, save: string) => sectionTables.map(table =>
  db.prepare(`DELETE FROM ${table} WHERE material_id = ?1 AND revision = (SELECT pending_revision FROM materials WHERE id = ?1 AND pending_save = ?2)
    AND NOT EXISTS (SELECT 1 FROM materials m WHERE m.id = ?1 AND ((${table}.revision = m.revision AND m.draft IS NOT NULL)
      OR ${table}.revision IS m.published_revision))`).bind(id, save))

/**
 * Statements that write material `id`'s draft sections and their passages, as they are, at the revision of save `save`,
 * which keeps them: they run after the save begins (`beganSave`), in place of its batches.
 */
export const keptSections = (db: D1Database, id: string, save: string) => [
  db.prepare(`INSERT INTO material_sections (material_id, revision, position, id, locator, text, format, page, start)
    SELECT s.material_id, m.pending_revision, s.position, s.id, s.locator, s.text, s.format, s.page, s.start
    FROM materials m JOIN material_sections s ON s.material_id = m.id AND s.revision = m.revision
    WHERE m.id = ?1 AND m.pending_save = ?2 AND m.draft IS NOT NULL`).bind(id, save),
  db.prepare(`INSERT INTO material_passages (material_id, revision, position, section_id, locator, body, terms)
    SELECT p.material_id, m.pending_revision, p.position, p.section_id, p.locator, p.body, p.terms
    FROM materials m JOIN material_passages p ON p.material_id = m.id AND p.revision = m.revision
    WHERE m.id = ?1 AND m.pending_save = ?2 AND m.draft IS NOT NULL`).bind(id, save),
]

/** The fields of material `m`'s save in progress that a batch reads before it writes (`PendingSave`). */
export const pendingFields = `m.pending_save AS save, m.pending_revision AS revision, json_extract(m.pending, '$.title') AS title,
  json_extract(m.pending, '$.edition') AS edition, m.draft IS NULL AND m.publication IS NULL AS creating,
  (SELECT COUNT(*) FROM material_sections written WHERE written.material_id = m.id AND written.revision = m.pending_revision) AS written`

/**
 * A save in progress as a batch reads it: its revision, the details its passages are found by, and how many sections it
 * holds. `save` is null when the material has none, as once a save completes.
 */
export interface PendingSave {
  save: string | null
  revision: number
  title: string
  edition: string | null
  /** Whether the save makes the material's first revision. */
  creating: number
  written: number
}

/**
 * The statements that write `batch` into material `id`'s save in progress `pending`: its sections and their searchable
 * passages, each guarded by the save's token and by the batch following the sections written so far, so a batch replayed
 * or out of order, or one of a save another replaced, writes nothing, and by `guard` when given (SQL over its own `args`,
 * numbered from ?7). In the last batch `complete` follow them: the statement that makes the revision the material's
 * (written only when the save holds the batch's sections) and what goes with it; then the revisions nothing holds go.
 */
export function sectionBatch(db: D1Database, id: string, pending: PendingSave, batch: MaterialSectionBatch, complete: D1PreparedStatement[],
  guard: { sql: string; args: readonly unknown[] } = { sql: '1', args: [] }) {
  const follows = `EXISTS (SELECT 1 FROM materials WHERE id = ?1 AND pending_save = ?2 AND pending_revision = ?3)
    AND (SELECT COUNT(*) FROM material_sections WHERE material_id = ?1 AND revision = ?3) = ?4
    AND NOT EXISTS (SELECT 1 FROM material_sections WHERE material_id = ?1 AND revision = ?3 AND id IN (SELECT value FROM json_each(?5)))
    AND ${guard.sql}`
  const args = [id, batch.save, pending.revision, batch.from, JSON.stringify(batch.sections.map(section => section.id))] as const
  const passages = materialPassages({ title: pending.title, edition: pending.edition ?? '', sections: batch.sections })
  return [
    db.prepare(`INSERT INTO material_passages (material_id, revision, position, section_id, locator, body, terms)
      SELECT ?1, ?3, (SELECT COALESCE(MAX(position) + 1, 0) FROM material_passages WHERE material_id = ?1 AND revision = ?3) + passage.key,
        json_extract(passage.value, '$.sectionId'), json_extract(passage.value, '$.locator'), json_extract(passage.value, '$.body'),
        json_extract(passage.value, '$.terms')
      FROM json_each(?6) passage WHERE ${follows}`).bind(...args, JSON.stringify(passages), ...guard.args),
    db.prepare(`INSERT INTO material_sections (material_id, revision, position, id, locator, text, format, page, start, batch_size)
      SELECT ?1, ?3, ?4 + section.key, json_extract(section.value, '$.id'), json_extract(section.value, '$.locator'),
        json_extract(section.value, '$.text'), json_extract(section.value, '$.format'), json_extract(section.value, '$.page'),
        json_extract(section.value, '$.start'), CASE WHEN section.key = 0 THEN json_array_length(?6) END
      FROM json_each(?6) section WHERE ${follows} RETURNING id`).bind(...args, JSON.stringify(batch.sections), ...guard.args),
    ...batch.last ? [...complete, ...staleRevisions(db, id)] : [],
  ]
}

/** The previous statement in this batch inserted all `count` sections (a SQL expression). */
export const insertedSectionBatch = (count: string) => `changes() = ${count}`

/** What a batch wrote: the sections its save holds, and the results of its statements (none for a replay). */
export type BatchResult = { written: number; results: D1Result[] } | 'changed' | 'duplicate'

/**
 * What a batch answers: the sections its save holds, or once the last completed it, the material as it is listed (the
 * statement at `completed` among the batch's results returns it); why it wrote nothing otherwise.
 */
export function batchAnswer<T>(written: BatchResult, last: boolean, completed: number): { written: number } | { material: T } | 'changed' | 'duplicate' {
  if (typeof written === 'string') return written
  if (!last) return { written: written.written }
  const material = written.results[completed]?.results[0] as T | undefined
  return material ? { material } : 'changed'
}

/**
 * Runs a batch's statements (`sectionBatch`): what it wrote, `changed` when the save was replaced or the batch does not
 * follow what it holds, `duplicate` when a section's id is one the save holds already. A batch replayed after it was
 * written (all but the last, which ends the save) answers as it did, while the save holds its sections at their positions.
 */
export async function writeBatch(db: D1Database, id: string, pending: PendingSave, batch: MaterialSectionBatch,
  statements: D1PreparedStatement[]): Promise<BatchResult> {
  if (pending.save !== batch.save || pending.written < batch.from) return 'changed'
  if (pending.written === batch.from) {
    const results = await db.batch(statements)
    if (results[1]!.results.length === batch.sections.length) {
      return { written: batch.from + batch.sections.length, results }
    }
  }
  // A concurrent replay may have won the write. Check the original batch boundaries and every stored field.
  const saved = await db.prepare(`SELECT (SELECT COUNT(*) FROM material_sections
        WHERE material_id = m.id AND revision = m.pending_revision) AS written,
      EXISTS (SELECT 1 FROM material_sections first WHERE (first.material_id, first.revision, first.position) = (?1, ?2, ?4)
        AND first.batch_size = json_array_length(?5)) AND NOT EXISTS (SELECT 1 FROM json_each(?5) incoming WHERE NOT EXISTS (
        SELECT 1 FROM material_sections s WHERE (s.material_id, s.revision, s.position) = (?1, ?2, ?4 + incoming.key)
        AND (s.id, s.locator, s.text, s.format, s.page, s.start) IS (json_extract(incoming.value, '$.id'),
          json_extract(incoming.value, '$.locator'), json_extract(incoming.value, '$.text'), json_extract(incoming.value, '$.format'),
          json_extract(incoming.value, '$.page'), json_extract(incoming.value, '$.start')))) AS matches
    FROM materials m WHERE m.id = ?1 AND m.pending_revision = ?2 AND m.pending_save = ?3`)
    .bind(id, pending.revision, batch.save, batch.from, JSON.stringify(batch.sections)).first<{ written: number; matches: number }>()
  if (!saved) return 'changed'
  if (saved.written === batch.from) return 'duplicate'
  return !batch.last && saved.matches ? { written: saved.written, results: [] } : 'changed'
}

/**
 * Removes the saves left unfinished past the claim window (`storedFileLimits.claimMs`), as the daily cleanup does: a
 * material whose first save never completed goes whole; any other keeps the revisions it had and loses the rows the save
 * wrote.
 */
export async function removeUnfinishedSaves(db: D1Database) {
  const settled = claimWindowStart()
  const stale = 'SELECT id FROM materials WHERE pending_at < ?1'
  await db.batch([
    db.prepare('DELETE FROM materials WHERE pending_at < ?1 AND draft IS NULL AND publication IS NULL').bind(settled),
    ...sectionTables.map(table => db.prepare(`DELETE FROM ${table} WHERE material_id IN (${stale}) AND revision = (SELECT m.pending_revision FROM materials m
      WHERE m.id = ${table}.material_id AND NOT ((m.pending_revision = m.revision AND m.draft IS NOT NULL) OR m.pending_revision IS m.published_revision))`)
      .bind(settled)),
    db.prepare('UPDATE materials SET pending = NULL, pending_revision = NULL, pending_save = NULL, pending_at = NULL WHERE pending_at < ?1').bind(settled),
  ])
}

/**
 * SQL: the material file `file` (a SQL expression) of scope `scope` (`collection_id = …`, or `user_id = … AND learning_id
 * = …`), as a material's content names it; NULL when the file is not of that scope.
 */
export const fileOfScope = (file: string, scope: string) => `(SELECT json_object('id', f.id, 'name', f.name, 'type', f.type, 'bytes', s.bytes)
  FROM material_files f JOIN stored_files s ON s.key = f.id WHERE f.id = ${file} AND ${scope})`

/** SQL: material `m`'s draft, publication or save in progress names the original `file` (a SQL expression). */
const namesFile = (file: string) =>
  `${file} IN (json_extract(m.draft, '$.file.id'), json_extract(m.publication, '$.file.id'), json_extract(m.pending, '$.file.id'))`

/**
 * SQL on the claim `file` of either material file kind: a material's draft, publication or save in progress names it. A
 * published revision's file never changes, so a citation or viewer of it keeps working while the revision is published.
 */
export const materialFileUse = `EXISTS (SELECT 1 FROM material_files f JOIN materials m
  ON m.collection_id = f.collection_id OR (m.user_id = f.user_id AND m.learning_id = f.learning_id)
  WHERE f.id = file.key AND ${namesFile('f.id')})`

/**
 * SQL: the learner ?1, signed in with session ?2, reads material `m`'s publication: a collection's through its audience or
 * preview, with `learning.read`; their own while they can add their own work to its learning.
 */
const publicationRead = `${materialAccess('m', '?1', 'preview', 'm.learning_id')} AND CASE WHEN m.user_id IS NULL
  THEN ${liveAccount('?1', learningAccess('learning.read'), '?2')}
  ELSE EXISTS (SELECT 1 ${learningFrom} WHERE g.id = m.learning_id AND ${readableLearning()} AND ${liveAccount('?1', learningAccess('learning.boards'), '?2')}) END`
/** SQL: the account ?1, signed in with session ?2, may read collection material `m`'s draft as staff. */
const draftRead = `m.collection_id IS NOT NULL AND m.draft IS NOT NULL AND ${liveAccount('?1', collectionStaffAccess('content.read', 'm.collection_id'), '?2')}`

/** The details of the requested revision of material `m`, or NULL when that revision is out of reach. */
const revisionContent = `CASE WHEN m.published_revision = ?4 AND (${publicationRead} OR ${draftRead}) THEN m.publication
  WHEN m.revision = ?4 AND ${draftRead} THEN m.draft END`

/** UTF-8, the encoding whose size a section's text counts as stored text (`material_sections.bytes`). */
const utf8 = new TextEncoder()
/** Material `m` is the learner ?1's own in learning ?3, which they can still add their own work to. */
const ownMaterial = `m.user_id = ?1 AND m.learning_id = ?3 AND m.learning_id IN (${ownWorkLearning})`
/** The fields of a learner's own material as its learning's overview lists it (`OwnMaterial`). */
export const ownMaterialFields = "m.id, json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.file') AS file"
/** An own material's row as `ownMaterialFields` read it. */
export const ownMaterialOf = (row: { id: string; title: string; file: string | null }): OwnMaterial =>
  ({ ...row, file: row.file ? JSON.parse(row.file) as MaterialFile : null })

/** Materials as their readers and owners use them: any material at a revision its reader may read, and a learner's own. */
export class Materials extends AccountRepository {
  constructor(private readonly c: RequestContext) { super(c) }

  /** The details a reader reads at `revision`: a publication, or a collection material's draft for its staff. */
  private content(id: string, revision: number, args: readonly unknown[]) {
    return this.db.prepare(`SELECT m.user_id IS NOT NULL AS own,
        ${revisionContent} AS content
      FROM materials m WHERE m.id = ?3`).bind(...args, id, revision)
  }

  /**
   * Material `id` at `revision`, as its reader may read it: its details, and its sections from position `from` up to a
   * batch of text, with the position the next page starts at (`MaterialRead`).
   */
  async read(id: string, revision: number, from: number): Promise<MaterialRead | null> {
    const args = await this.args()
    const bounds = { count: pageLimits.materialSections, bytes: pageLimits.materialBytes }
    const rows = `SELECT s.id, s.locator, s.text, s.format, s.page, s.start, s.position,
        s.bytes + length(CAST(s.locator AS BLOB)) AS size
      FROM materials m JOIN material_sections s ON (s.material_id, s.revision) = (m.id, ?4)
      WHERE m.id = ?3 AND (${revisionContent}) IS NOT NULL AND s.position >= ?5 ORDER BY s.position`
    const [details, sections] = await this.db.batch([
      this.content(id, revision, args), this.db.prepare(bytePage(rows, 'position', bounds)).bind(...args, id, revision, from),
    ])
    const row = details!.results[0] as { own: number; content: string | null } | undefined
    if (!row?.content) return null
    const { page, last } = bytePageOf(sections!.results as (SectionRow & { position: number; page_start: number })[], bounds)
    return { material: { ...JSON.parse(row.content) as MaterialDetails, id, revision, own: row.own === 1 },
      sections: page.map(sectionOf), next: last ? last.position + 1 : null }
  }

  /**
   * Serves the original of material `id` at `revision` to whoever may read that revision: shown in place when the browser
   * shows its format (`browserView`: a PDF, audio, video), saved under its name otherwise (a presentation, a document).
   */
  async serveFile(id: string, revision: number) {
    const row = await this.content(id, revision, await this.args()).first<{ own: number; content: string | null }>()
    const file = row?.content ? (JSON.parse(row.content) as MaterialDetails).file : null
    if (!row || !file) return notFound(this.c)
    return serveStoredObject(this.c, row.own ? 'own_material_file' : 'material_file', file.id, { download: browserView(materialViewOf(file.type)) ? undefined : file.name })
  }

  /**
   * Begins adding the learner's own material `id` to learning `learningId` with its title, naming its original `file` (one
   * the learner uploaded to the learning) or none: the save its sections are written in (`writeOwnSections`). Beginning
   * again a material not yet added starts its save over; one added never changes. Null when the learning is out of reach,
   * or the file is not the learner's there, or the material was added.
   */
  async beginOwn(learningId: string, id: string, title: string, file: string | null): Promise<MaterialSave | null> {
    const save = newId()
    const args = [...await this.args(), learningId, id] as const
    const ownFile = fileOfScope('?6', 'f.user_id = ?1 AND f.learning_id = g.id')
    const details = JSON.stringify({ title, edition: '', sourceUrl: '', bankSlugs: [], file: null } satisfies MaterialDetails)
    const [begun] = await this.db.batch([
      this.db.prepare(`INSERT INTO materials (id, user_id, learning_id, revision, pending, pending_revision, pending_save, pending_at)
        SELECT ?4, ?1, g.id, 0, json_set(?5, '$.file', json(${ownFile})), 0, ?7, ?8 FROM (${ownWorkLearning}) g
        WHERE (?6 IS NULL OR ${ownFile} IS NOT NULL)
        ON CONFLICT(id) DO UPDATE SET pending = excluded.pending, pending_save = excluded.pending_save, pending_at = excluded.pending_at
          WHERE materials.user_id = excluded.user_id AND materials.learning_id = excluded.learning_id AND materials.publication IS NULL
        RETURNING pending_revision AS revision, pending_save AS save`).bind(...args, details, file, save, Date.now()),
      ...beganSave(this.db, id, save),
    ])
    return (begun!.results[0] as MaterialSave | undefined) ?? null
  }

  /**
   * Writes a batch of the learner's own material `id` being added to learning `learningId`; the last batch adds it. Its
   * text counts toward the learner's stored text (`text`), so a batch that would take them past their text quota writes
   * nothing and answers the quota and the bytes they keep. What the batch wrote (`writeBatch`), and the material as its
   * learning lists it once added; null when it is out of reach.
   */
  async writeOwnSections(learningId: string, id: string, batch: MaterialSectionBatch, text: TextUse) {
    const bytes = batch.sections.reduce((sum, section) => sum + utf8.encode(section.text).byteLength, 0)
    const args = [...await this.args(), learningId, id, bytes] as const
    const read = () => this.db.prepare(`SELECT ${pendingFields}, storage.room, storage.used, storage.quota
      FROM materials m, ${textStorageOf(text, '?1', '?5')} WHERE m.id = ?4 AND ${ownMaterial}`)
      .bind(...args).first<PendingSave & { room: number; used: number; quota: number }>()
    const pending = await read()
    if (!pending) return null
    if (!pending.room && pending.written === batch.from) return { text: quotaUse(pending) }
    const added = this.db.prepare(`UPDATE materials AS m SET published_revision = 0, publication = pending, pending = NULL, pending_revision = NULL,
        pending_save = NULL, pending_at = NULL
      WHERE m.id = ? AND m.pending_save = ? AND ${insertedSectionBatch('?')}
      RETURNING id, json_extract(publication, '$.title') AS title, json_extract(publication, '$.file') AS file`)
      .bind(id, batch.save, batch.sections.length)
    const guard = { sql: textStorageRoom(text, '?7', '?8'), args: [this.actor, bytes] }
    const answer = batchAnswer<{ id: string; title: string; file: string | null }>(
      await writeBatch(this.db, id, pending, batch, sectionBatch(this.db, id, pending, batch, [added], guard)), batch.last, 2)
    if (answer === 'duplicate') {
      // A batch past the quota writes nothing, as a duplicate does: another save may have filled it meanwhile.
      const now = await read()
      if (now && !now.room) return { text: quotaUse(now) }
    }
    return typeof answer === 'object' && 'material' in answer ? { material: ownMaterialOf(answer.material) } : answer
  }

  /** The learner's own material `id` in learning `learningId`, as its overview lists it, once added. */
  async ownSummary(learningId: string, id: string) {
    const row = await this.db.prepare(`SELECT ${ownMaterialFields} FROM materials m WHERE m.id = ?4 AND ${ownMaterial} AND m.publication IS NOT NULL`)
      .bind(...await this.args(), learningId, id).first<{ id: string; title: string; file: string | null }>()
    return row && ownMaterialOf(row)
  }

  /**
   * Removes the learner's own material `id` from learning `learningId`, added or being added, with its sections and
   * passages; its original goes with the sweep.
   */
  async removeOwn(learningId: string, id: string) {
    return !!await this.db.prepare(`DELETE FROM materials WHERE id IN (SELECT m.id FROM materials m WHERE m.id = ?4 AND ${ownMaterial}) RETURNING id`)
      .bind(...await this.args(), learningId, id).first()
  }
}
