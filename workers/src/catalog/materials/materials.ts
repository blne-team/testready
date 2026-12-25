import {
  browserView, materialViewOf, newId, pageLimits, searchLimits, type Locale, type MaterialDetails, type MaterialFile, type MaterialPassage, type MaterialRead, type MaterialSave, type MaterialSection,
  type MaterialSectionBatch, type MaterialTextFormat, type OwnMaterial, type ItemPage, type LearnerMaterial,
} from '@testready/shared'
import type { Scope } from '../../access/access'
import { collectionOpen, ownWorkPlace } from '../../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { allowed } from '../../access/sql/rule'
import { bytePage, bytePageOf, pageOf, type RequestContext } from '../../platform/web/http'
import { notFound, sortCursorOf, type SortCursor } from '../../platform/web/request'
import { quotaUse, textStorageOf, textStorageRoom, type TextUse } from '../../platform/storage/quotas'
import { claimWindowStart, storedFiles } from '../../platform/storage/stored-objects'
import { within, type Within } from '../courses'
import { materialHeading, materialPassages, materialQuery, organizationTerm } from './material-text'

/**
 * The one store of materials (design/learning.md §8), for both scopes: a collection's materials, which staff edit as drafts
 * and publish (`MaterialRepository` in management), and a member's own materials in a learning, added once and private to
 * them. Every reader reads a material's sections through `Materials.read`, and searches and cites its publication through
 * `citations.ts`. Every writer saves a revision the same way (`MaterialStore`): its details first, which start a save
 * (`MaterialSave`), then its sections in batches (`sectionBatch`, `writeBatch`), the last of which completes the revision.
 */

type SectionRow = { id: string; locator: string; text: string; format: MaterialTextFormat; page: number | null; start: number | null }
const sectionOf = ({ id, locator, text, format, page, start }: SectionRow): MaterialSection =>
  ({ id, locator, text, format, ...(page !== null && { page }), ...(start !== null && { start }) })

const sectionTables = ['material_sections', 'material_passages'] as const

/** SQL: row `row` of a section table is of a revision its material holds: its draft's, its publication's or, with `saving`, its save's in progress. */
const heldRevision = (row: string, saving: boolean) => `EXISTS (SELECT 1 FROM materials m WHERE m.organization_id = ${row}.organization_id AND m.id = ${row}.material_id
  AND ((${row}.revision = m.revision AND m.draft IS NOT NULL) OR ${row}.revision IS m.published_revision${saving ? ` OR ${row}.revision IS m.pending_revision` : ''}))`

/** The fields of material `m`'s save in progress that a batch reads before it writes (`PendingSave`). */
export const pendingFields = `m.pending_save AS save, m.pending_revision AS revision, json_extract(m.pending, '$.title') AS title,
  json_extract(m.pending, '$.edition') AS edition, m.draft IS NULL AND m.publication IS NULL AS creating,
  (SELECT COUNT(*) FROM material_sections written WHERE written.organization_id = m.organization_id AND written.material_id = m.id AND written.revision = m.pending_revision) AS written`
/** Ends material `m`'s save in progress, in the statement that makes it the material's revision. */
export const savedPending = 'pending = NULL, pending_revision = NULL, pending_save = NULL, pending_at = NULL'

/**
 * A save in progress as a batch reads it: its revision, the details its passages are found by, and how many sections it
 * holds. `save` is null when the material has none, as once a save completes.
 */
export interface PendingSave {
  save: string | null
  revision: number
  title: string
  edition: string
  /** Whether the save makes the material's first revision. */
  creating: number
  written: number
}

/**
 * SQL: the statement before this one in the batch wrote its `count` sections, and material `m`'s save now holds `total` of
 * them, so its last batch completes it.
 */
export const completesSave = (count: string, total: string) => `changes() = ${count} AND (SELECT COUNT(*) FROM material_sections whole
  WHERE whole.organization_id = m.organization_id AND whole.material_id = m.id AND whole.revision = m.pending_revision) = ${total}`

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

/** The saves of materials, for the repositories that decide who may make them. */
export abstract class MaterialStore extends ScopedRepository {
  /**
   * Statements that delete the section rows and passages of material `id`'s revisions nothing holds any more: not its
   * draft, its publication or its save in progress. A save that completes, a publication and a withdrawal run them.
   */
  protected staleRevisions(id: string) {
    return sectionTables.map(table => this.db.prepare(`DELETE FROM ${table} WHERE organization_id = ?1 AND material_id = ?2 AND NOT ${heldRevision(table, true)}`)
      .bind(this.scope.organization, id))
  }

  /**
   * Statements that run after a save `save` of material `id` begins: they drop the rows an earlier, unfinished save left at
   * its revision, which the new save writes again.
   */
  protected beganSave(id: string, save: string) {
    return sectionTables.map(table => this.db.prepare(`DELETE FROM ${table} WHERE organization_id = ?1 AND material_id = ?2
      AND revision = (SELECT pending_revision FROM materials WHERE organization_id = ?1 AND id = ?2 AND pending_save = ?3) AND NOT ${heldRevision(table, false)}`)
      .bind(this.scope.organization, id, save))
  }

  /**
   * Statements that write material `id`'s draft sections and their passages, as they are, at the revision of save `save`,
   * whose `details` they are now found by: they run after the save begins (`beganSave`), in place of its batches.
   */
  protected keptSections(id: string, save: string, details: Pick<MaterialDetails, 'title' | 'edition'>) {
    const { organization } = this.scope
    const kept = (table: string) => `FROM materials m JOIN ${table} kept ON kept.organization_id = m.organization_id AND kept.material_id = m.id AND kept.revision = m.revision
      WHERE m.organization_id = ?1 AND m.id = ?2 AND m.pending_save = ?3 AND m.draft IS NOT NULL`
    return [
      this.db.prepare(`INSERT INTO material_sections (organization_id, material_id, revision, position, id, locator, text, format, page, start)
        SELECT ?1, ?2, m.pending_revision, kept.position, kept.id, kept.locator, kept.text, kept.format, kept.page, kept.start ${kept('material_sections')}`).bind(organization, id, save),
      this.db.prepare(`INSERT INTO material_passages (organization_id, material_id, revision, position, section_id, locator, body, heading, words)
        SELECT ?1, ?2, m.pending_revision, kept.position, kept.section_id, kept.locator, kept.body, ?4, kept.words ${kept('material_passages')}`)
        .bind(organization, id, save, materialHeading(organization, details)),
    ]
  }

  /**
   * The statements that write `batch` into material `id`'s save in progress `pending`: its sections and their searchable
   * passages, each guarded by the save's token and by the batch following the sections written so far, so a batch replayed
   * or out of order, or one of a save another replaced, writes nothing, and by `guard` when given (SQL over its own `args`,
   * from ?10). In the last batch `complete` follow them: the statement that makes the revision the material's (written only
   * when the save holds the batch's sections, `completesSave`) and what goes with it; then the revisions nothing holds go.
   */
  protected sectionBatch(id: string, pending: PendingSave, batch: MaterialSectionBatch, complete: D1PreparedStatement[], guard: { sql: string; args: readonly unknown[] } = { sql: '1', args: [] }) {
    const follows = `EXISTS (SELECT 1 FROM materials WHERE organization_id = ?1 AND id = ?3 AND pending_save = ?4 AND pending_revision = ?5)
      AND (SELECT COUNT(*) FROM material_sections WHERE organization_id = ?1 AND material_id = ?3 AND revision = ?5) = ?6
      AND NOT EXISTS (SELECT 1 FROM material_sections WHERE organization_id = ?1 AND material_id = ?3 AND revision = ?5 AND id IN (SELECT value FROM json_each(?7)))
      AND ${guard.sql}`
    const args = [id, batch.save, pending.revision, batch.from, JSON.stringify(batch.sections.map(section => section.id))] as const
    return [
      this.prepare(`INSERT INTO material_passages (organization_id, material_id, revision, position, section_id, locator, body, heading, words)
        SELECT ?1, ?3, ?5, (SELECT COALESCE(MAX(position) + 1, 0) FROM material_passages WHERE organization_id = ?1 AND material_id = ?3 AND revision = ?5) + passage.key,
          json_extract(passage.value, '$.sectionId'), json_extract(passage.value, '$.locator'), json_extract(passage.value, '$.body'), ?9, json_extract(passage.value, '$.words')
        FROM json_each(?8) passage WHERE ${follows}`, ...args, JSON.stringify(materialPassages(batch.sections)), materialHeading(this.scope.organization, pending), ...guard.args),
      this.prepare(`INSERT INTO material_sections (organization_id, material_id, revision, position, id, locator, text, format, page, start, batch_size)
        SELECT ?1, ?3, ?5, ?6 + section.key, json_extract(section.value, '$.id'), json_extract(section.value, '$.locator'),
          json_extract(section.value, '$.text'), json_extract(section.value, '$.format'), json_extract(section.value, '$.page'),
          json_extract(section.value, '$.start'), CASE WHEN section.key = 0 THEN ?9 END
        FROM json_each(?8) section WHERE ${follows} RETURNING id`, ...args, JSON.stringify(batch.sections), batch.sections.length, ...guard.args),
      ...batch.last ? [...complete, ...this.staleRevisions(id)] : [],
    ]
  }

  /**
   * Runs a batch's statements (`sectionBatch`): what it wrote, `changed` when the save was replaced or the batch does not
   * follow what it holds, `duplicate` when a section's id is one the save holds already. A batch replayed after it was
   * written (all but the last, which ends the save) answers as it did, while the save holds its sections at their positions.
   */
  protected async writeBatch(id: string, pending: PendingSave, batch: MaterialSectionBatch, statements: D1PreparedStatement[]): Promise<BatchResult> {
    if (pending.save !== batch.save || pending.written < batch.from) return 'changed'
    if (pending.written === batch.from) {
      const results = await this.db.batch(statements)
      if (results[1]!.results.length === batch.sections.length) return { written: batch.from + batch.sections.length, results }
    }
    // A concurrent replay may have won the write. Check the original batch boundaries and every stored field.
    const saved = await this.db.prepare(`SELECT (SELECT COUNT(*) FROM material_sections WHERE organization_id = ?1 AND material_id = m.id AND revision = m.pending_revision) AS written,
        EXISTS (SELECT 1 FROM material_sections first WHERE (first.organization_id, first.material_id, first.revision, first.position) = (?1, ?2, ?3, ?5)
          AND first.batch_size = json_array_length(?6)) AND NOT EXISTS (SELECT 1 FROM json_each(?6) incoming WHERE NOT EXISTS (
          SELECT 1 FROM material_sections s WHERE (s.organization_id, s.material_id, s.revision, s.position) = (?1, ?2, ?3, ?5 + incoming.key)
          AND (s.id, s.locator, s.text, s.format, s.page, s.start) IS (json_extract(incoming.value, '$.id'),
            json_extract(incoming.value, '$.locator'), json_extract(incoming.value, '$.text'), json_extract(incoming.value, '$.format'),
            json_extract(incoming.value, '$.page'), json_extract(incoming.value, '$.start')))) AS matches
      FROM materials m WHERE m.organization_id = ?1 AND m.id = ?2 AND m.pending_revision = ?3 AND m.pending_save = ?4`)
      .bind(this.scope.organization, id, pending.revision, batch.save, batch.from, JSON.stringify(batch.sections)).first<{ written: number; matches: number }>()
    if (!saved) return 'changed'
    if (saved.written === batch.from) return 'duplicate'
    return !batch.last && saved.matches ? { written: saved.written, results: [] } : 'changed'
  }
}

/**
 * Removes the saves left unfinished past the claim window (`storedFileLimits.claimMs`) in every organization, as the daily
 * cleanup does: a material whose first save never completed goes whole; any other keeps the revisions it had and loses the
 * rows the save wrote.
 */
export async function removeUnfinishedSaves(db: D1Database) {
  const settled = claimWindowStart()
  await db.batch([
    db.prepare(`DELETE FROM resources WHERE (organization_id, id) IN (SELECT organization_id, id FROM materials
      WHERE pending_at < ?1 AND draft IS NULL AND publication IS NULL)`).bind(settled),
    ...sectionTables.map(table => db.prepare(`DELETE FROM ${table} WHERE (organization_id, material_id, revision) IN
      (SELECT organization_id, id, pending_revision FROM materials WHERE pending_at < ?1) AND NOT ${heldRevision(table, false)}`).bind(settled)),
    db.prepare(`UPDATE materials SET ${savedPending} WHERE pending_at < ?1`).bind(settled),
  ])
}

/**
 * SQL: the material file `file` (a SQL expression) of the organization in scope `scope` (`f.collection_id = …`, or
 * `f.owner_id = … AND f.learning_id = …`), as a material's content names it; NULL when the file is not of that scope.
 */
export const fileOfScope = (file: string, scope: string) => `(SELECT json_object('id', f.id, 'name', f.name, 'type', f.type, 'bytes', s.bytes)
  FROM material_files f JOIN stored_files s ON s.organization_id = f.organization_id AND s.key = f.id WHERE f.organization_id = ?1 AND f.id = ${file} AND ${scope})`

/**
 * SQL on the claim `file` of a material's original: a material's draft, publication or save in progress names it. A
 * published revision's file never changes, so a citation or viewer of it keeps working while the revision is published.
 */
export const materialFileUse = `EXISTS (SELECT 1 FROM material_files f JOIN materials m ON m.organization_id = f.organization_id
  AND (m.collection_id = f.collection_id OR (m.owner_id = f.owner_id AND m.learning_id = f.learning_id))
  WHERE f.organization_id = file.organization_id AND f.id = file.key
    AND f.id IN (json_extract(m.draft, '$.file.id'), json_extract(m.publication, '$.file.id'), json_extract(m.pending, '$.file.id')))`

/**
 * SQL: the session reads material `m`'s publication: a collection's while the collection is open, with `learning.view` on
 * the material; the member's own while the learning it is in opens for them.
 */
const publicationRead = `CASE WHEN m.owner_id IS NULL THEN ${allowed('learning.view', 'm.id')} AND ${collectionOpen('m.collection_id')}
  ELSE ${allowed('personal.view', 'm.id')} AND ${ownWorkPlace('m.learning_id')} END`
/** SQL: the session reads collection material `m`'s draft, and its publication, as staff. */
const draftRead = `(m.collection_id IS NOT NULL AND ${allowed('content.read', 'm.id')})`
/** The details of revision ?4 of material `m`, or NULL when that revision is out of reach. */
const revisionContent = `CASE WHEN m.published_revision = ?4 AND (${draftRead} OR ${publicationRead}) THEN m.publication
  WHEN m.revision = ?4 AND m.draft IS NOT NULL AND ${draftRead} THEN m.draft END`

/** UTF-8, the encoding whose size a section's text counts as stored text (`material_sections.bytes`). */
const utf8 = new TextEncoder()
/** The fields of a member's own material as its learning's overview lists it (`OwnMaterial`). */
export const ownMaterialFields = "m.id, json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.file') AS file"
/** An own material's row as `ownMaterialFields` read it. */
export const ownMaterialOf = (row: { id: string; title: string; file: string | null }): OwnMaterial =>
  ({ ...row, file: row.file ? JSON.parse(row.file) as MaterialFile : null })

type PublishedRow = Pick<LearnerMaterial, 'id' | 'revision' | 'title' | 'edition'> & { type: string | null; courseId: string; courseTitle: string; accessNote: string; opens: number }
const publishedTitle = "json_extract(m.publication, '$.title')"
const publishedOrder = ['c.title COLLATE NOCASE', 'c.id', `NOT ${allowed('learning.view', 'm.id')}`, `${publishedTitle} COLLATE NOCASE`, 'm.id']
const learnerMaterial = ({ type, courseId, courseTitle, accessNote, opens, ...material }: PublishedRow): LearnerMaterial =>
  ({ ...material, view: type === null ? null : materialViewOf(type) ?? null, collection: { id: courseId, title: courseTitle }, locked: opens ? null : { note: accessNote } })

/** Materials as their readers and owners use them: any material at a revision its reader may read, and a member's own. */
export class Materials extends MaterialStore {
  constructor(scope: Scope) { super(scope) }

  /** A page of the published materials of the courses within `filter`, by course, what opens before what is locked, then title. */
  async published(cursor: SortCursor | null, filter: Within = {}): Promise<ItemPage<LearnerMaterial>> {
    const after = cursor ?? []
    const only = within(filter, 'c.id', publishedTitle, 3 + after.length)
    const { results } = await this.publishedRows(`${only.sql} AND ${cursor ? `(${publishedOrder.join(', ')}) > (?3, ?4, ?5, ?6, ?7)` : '1'} ORDER BY ${publishedOrder.join(', ')} LIMIT ${pageLimits.courseMaterials + 1}`, ...after, ...only.args)
    const { page, last } = pageOf(results, pageLimits.courseMaterials)
    return { items: page.map(learnerMaterial), nextCursor: last ? sortCursorOf(last.courseTitle, last.courseId, last.opens ? 0 : 1, last.title, last.id) : null }
  }

  /** The published material `id` of a course, which the session may read or know of. */
  async publishedOne(id: string): Promise<LearnerMaterial | null> {
    const { results: [row] } = await this.publishedRows('m.id = ?3', id)
    return row ? learnerMaterial(row) : null
  }

  private publishedRows(where: string, ...args: unknown[]) {
    return this.prepare(`SELECT m.id, m.published_revision AS revision, ${publishedTitle} AS title, json_extract(m.publication, '$.edition') AS edition, json_extract(m.publication, '$.file.type') AS type,
        c.id AS courseId, c.title AS courseTitle, c.access_note AS accessNote, ${allowed('learning.view', 'm.id')} AS opens
      FROM materials m INDEXED BY materials_collection JOIN collections c ON c.organization_id = ?1 AND c.id = m.collection_id
      WHERE m.organization_id = ?1 AND m.published_revision IS NOT NULL AND ${collectionOpen('c.id')} AND (${allowed('learning.view', 'm.id')} OR ${allowed('content.discover', 'm.id')}) AND ${where}`, ...args).all<PublishedRow>()
  }

  /**
   * The passages that best match the words of `question`, of the materials that open for the session or that it prepares,
   * best first: a published one as it is published, else its draft. What is closed to it is never searched. Each match is checked against the materials that open, found once, and only
   * the best are looked up. The one search of study materials, for whoever asks: people, their agents and
   * the tutor.
   */
  async search(question: string, filter: Within = {}): Promise<MaterialPassage[]> {
    const language = (await this.prepare('SELECT content_locale FROM organization_settings WHERE organization_id = ?1 AND ?2 IS NOT NULL').first<Locale>('content_locale'))!
    const terms = materialQuery(question, language)
    if (!terms) return []
    const searched = 'COALESCE(m.publication, m.draft)'
    const searchedTitle = `json_extract(${searched}, '$.title')`
    const opens = `(m.published_revision IS NOT NULL AND ${collectionOpen('c.id')} AND ${allowed('learning.view', 'm.id')})`
    const only = within(filter, 'c.id', searchedTitle, 5)
    const { results } = await this.prepare(`WITH open AS MATERIALIZED (SELECT m.id, COALESCE(m.published_revision, m.revision) AS revision, ${searchedTitle} AS title, json_extract(${searched}, '$.edition') AS edition, c.id AS courseId, c.title AS courseTitle, ${opens} AS opens
        FROM materials m INDEXED BY materials_collection JOIN collections c ON c.organization_id = ?1 AND c.id = m.collection_id
        WHERE m.organization_id = ?1 AND (${opens} OR ${allowed('content.read', 'm.id')}) AND ${only.sql}),
      best AS MATERIALIZED (SELECT s.material_id, s.revision, s.section_id, s.position, s.body, bm25(material_search) AS rank FROM material_search CROSS JOIN material_passages s ON s.rowid = material_search.rowid
        WHERE material_search MATCH ?3 AND s.organization_id = ?1 AND (s.material_id, s.revision) IN (SELECT id, revision FROM open) ORDER BY rank, s.material_id, s.position LIMIT ?4)
      SELECT open.id, open.revision, open.title, open.edition, open.courseId, open.courseTitle, open.opens, section.id AS sectionId, section.locator, section.position, best.body AS text
      FROM best CROSS JOIN open ON open.id = best.material_id CROSS JOIN material_sections section ON section.organization_id = ?1 AND section.material_id = best.material_id AND section.revision = best.revision AND section.id = best.section_id
      ORDER BY best.rank, best.material_id, best.position`,
    `${organizationTerm(this.scope.organization)} AND (${terms})`, searchLimits.materialPassages, ...only.args)
      .all<Pick<LearnerMaterial, 'id' | 'revision' | 'title' | 'edition'> & { courseId: string; courseTitle: string; opens: number; sectionId: string; locator: string; position: number; text: string }>()
    return results.map(({ id, revision, title, edition, courseId, courseTitle, opens: open, sectionId, locator, position, text }) =>
      ({ material: { id, revision, title, edition }, collection: { id: courseId, title: courseTitle }, section: { id: sectionId, locator, position }, text, opens: open === 1 }))
  }

  /** The details a reader reads at `revision`: a publication, or a collection material's draft for its staff. */
  private content(id: string, revision: number) {
    return this.prepare(`SELECT m.owner_id IS NOT NULL AS own, ${revisionContent} AS content FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3`, id, revision)
  }

  /**
   * Material `id` at `revision`, as its reader may read it: its details, and its sections from position `from` up to a
   * batch of text, with the position the next page starts at (`MaterialRead`); of its sections only `named`, if given.
   */
  async read(id: string, revision: number, from: number, named: readonly string[] | null = null): Promise<MaterialRead | null> {
    const bounds = { count: pageLimits.materialSections, bytes: pageLimits.materialBytes }
    const rows = `SELECT s.id, s.locator, s.text, s.format, s.page, s.start, s.position, s.bytes + length(CAST(s.locator AS BLOB)) AS size
      FROM materials m JOIN material_sections s ON (s.organization_id, s.material_id, s.revision) = (?1, m.id, ?4)
      WHERE m.organization_id = ?1 AND m.id = ?3 AND (${revisionContent}) IS NOT NULL AND s.position >= ?5 AND (?6 IS NULL OR s.id IN (SELECT value FROM json_each(?6))) ORDER BY s.position`
    const [details, sections] = await this.db.batch([this.content(id, revision), this.prepare(bytePage(rows, 'position', bounds), id, revision, from, named && JSON.stringify(named))])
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
  async serveFile(c: RequestContext, id: string, revision: number) {
    const row = await this.content(id, revision).first<{ own: number; content: string | null }>()
    const file = row?.content ? (JSON.parse(row.content) as MaterialDetails).file : null
    if (!row || !file) return notFound(c)
    return storedFiles(c).serve(c, file.id, { personal: row.own === 1, download: browserView(materialViewOf(file.type)) ? undefined : file.name })
  }

  /**
   * Begins adding the member's own material `id` to learning `learningId` with its title, naming its original `file` (one
   * the member uploaded to the learning) or none: the save its sections are written in (`writeOwnSections`). Beginning
   * again a material not yet added starts its save over; one added never changes. Null when the learning is out of reach,
   * or the file is not the member's there, or the material was added.
   */
  async beginOwn(learningId: string, id: string, title: string, file: string | null): Promise<MaterialSave | null> {
    const save = newId()
    const details = JSON.stringify({ title, edition: '', sourceUrl: '', practiceSetIds: [], file: null } satisfies MaterialDetails)
    // ?3 the material, ?4 the learning, ?5 the file, ?6 the details without it, ?7 the save, ?8 when it began.
    const ownFile = fileOfScope('?5', `f.owner_id = ${me} AND f.learning_id = ?4`)
    const may = `${allowed('personal.manage', me)} AND ${ownWorkPlace('?4')} AND (?5 IS NULL OR ${ownFile} IS NOT NULL)`
    const results = await this.db.batch([
      this.prepare(`${withMe} INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'material', ${me}
        WHERE ${may} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, learningId, file),
      this.prepare(`${withMe} INSERT INTO materials (organization_id, id, owner_id, learning_id, pending, pending_revision, pending_save, pending_at)
        SELECT ?1, ?3, ${me}, ?4, ?5, 0, ?6, ?7 WHERE changes() = 1`, id, learningId, details, save, Date.now()),
      this.prepare(`${withMe} UPDATE materials AS m SET pending = json_set(?6, '$.file', json(${ownFile})), pending_save = ?7, pending_at = ?8
        WHERE m.organization_id = ?1 AND m.id = ?3 AND m.owner_id = ${me} AND m.learning_id = ?4 AND m.publication IS NULL AND ${may}
        RETURNING pending_revision AS revision, pending_save AS save`, id, learningId, file, details, save, Date.now()),
      ...this.beganSave(id, save),
    ])
    return (results[2]!.results[0] as MaterialSave | undefined) ?? null
  }

  /**
   * Writes a batch of the member's own material `id` being added to learning `learningId`; the last batch adds it. Its
   * text counts toward the member's stored text (`text`), so a batch that would take them past their text quota writes
   * nothing and answers the quota and the bytes they keep. What the batch wrote (`writeBatch`), and the material as its
   * learning lists it once added; null when it is out of reach.
   */
  async writeOwnSections(learningId: string, id: string, batch: MaterialSectionBatch, text: TextUse) {
    const bytes = batch.sections.reduce((sum, section) => sum + utf8.encode(section.text).byteLength, 0)
    const read = () => this.prepare(`${withMe} SELECT ${pendingFields}, storage.room, storage.used, storage.quota
      FROM materials m, ${textStorageOf(text, me, '?5')} WHERE m.organization_id = ?1 AND m.id = ?3 AND m.owner_id = ${me} AND m.learning_id = ?4
        AND ${allowed('personal.manage', 'm.id')} AND ${ownWorkPlace('?4')}`, id, learningId, bytes)
      .first<PendingSave & { room: number; used: number; quota: number }>()
    const pending = await read()
    if (!pending) return null
    if (!pending.room && pending.written === batch.from) return { text: quotaUse(pending) }
    const added = this.db.prepare(`UPDATE materials AS m SET published_revision = 0, publication = pending, ${savedPending}
      WHERE m.organization_id = ?1 AND m.id = ?2 AND m.pending_save = ?3 AND ${completesSave('?4', '?5')}
      RETURNING id, json_extract(publication, '$.title') AS title, json_extract(publication, '$.file') AS file`)
      .bind(this.scope.organization, id, batch.save, batch.sections.length, batch.from + batch.sections.length)
    const owner = '(SELECT owner_id FROM materials WHERE organization_id = ?1 AND id = ?3)'
    const guard = { sql: textStorageRoom(text, owner, '?10'), args: [bytes] }
    const answer = batchAnswer<{ id: string; title: string; file: string | null }>(
      await this.writeBatch(id, pending, batch, this.sectionBatch(id, pending, batch, [added], guard)), batch.last, 2)
    if (answer === 'duplicate') {
      // A batch past the quota writes nothing, as a duplicate does: another save may have filled it meanwhile.
      const now = await read()
      if (now && !now.room) return { text: quotaUse(now) }
    }
    return typeof answer === 'object' && 'material' in answer ? { material: ownMaterialOf(answer.material) } : answer
  }

  /** Whether the member's own material `id` was added to learning `learningId`. */
  async addedOwn(learningId: string, id: string) {
    return !!await this.prepare(`SELECT 1 FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3 AND m.learning_id = ?4 AND m.publication IS NOT NULL
      AND ${allowed('personal.view', 'm.id')}`, id, learningId).first()
  }

  /**
   * Removes the member's own material `id` from learning `learningId`, added or being added, with its sections and
   * passages; its original goes with the sweep. They may, also once the learning is closed to them.
   */
  async removeOwn(learningId: string, id: string) {
    return !!await this.prepare(`DELETE FROM resources WHERE organization_id = ?1 AND id = ?3 AND ${allowed('personal.manage', '?3')}
      AND EXISTS (SELECT 1 FROM materials WHERE organization_id = ?1 AND id = ?3 AND learning_id = ?4) RETURNING id`, id, learningId).first()
  }
}
