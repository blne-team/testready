import {
  itemView, newId, pageLimits, type ExamDraft, type ExamInput, type ExamSetChoice, type ExamSummary, type ManagedCollection, type ManagedCollectionPage, type PracticeSetBatch,
  type PracticeSetPage, type PracticeSetSummary, type Question, type SavedExam, type WritableCollection,
} from '@testready/shared'
import { capabilities } from '../access/access'
import { ScopedRepository } from '../access/repository'
import { allowed } from '../access/rule'
import { organizationTerm, questionTerms, releasedTerms, searchTerms } from '../catalog/material-text'
import { examQuestions, newestRelease, releaseQuestions, sectionsReleased } from '../catalog/releases'
import { AuditSql } from '../platform/audit'
import { pageOf } from '../platform/http'
import { cursorOf, sortCursorOf, type KeysetCursor, type SortCursor } from '../platform/request'

type CollectionRow = Omit<ManagedCollection, 'hasPublishedContent' | 'can'> & { hasPublishedContent: number }
/** A collection can be published once it has a practice release, a published material or a published learning of its staff. */
const hasContent = (collection: string) => `(EXISTS (SELECT 1 FROM practice_sets WHERE organization_id = ?1 AND collection_id = ${collection} AND published_revision IS NOT NULL)
  OR EXISTS (SELECT 1 FROM materials WHERE organization_id = ?1 AND collection_id = ${collection} AND published_revision IS NOT NULL)
  OR EXISTS (SELECT 1 FROM learnings WHERE organization_id = ?1 AND collection_id = ${collection} AND owner_id IS NULL AND published_revision IS NOT NULL))`
const collectionFields = `c.id, c.title, c.paid_note AS paidNote, c.revision, ${hasContent('c.id')} AS hasPublishedContent,
  CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'draft' END AS status`

const setFields = `d.id, d.collection_id AS collectionId, d.title, d.exam_only AS examOnly, d.revision, d.published_revision AS publishedRevision,
  (SELECT COUNT(*) FROM practice_set_questions q WHERE q.organization_id = ?1 AND q.practice_set_id = d.id) AS questionCount`
type SetRow = Omit<PracticeSetSummary, 'examOnly'> & { examOnly: number }
const setSummary = ({ examOnly, ...row }: SetRow): PracticeSetSummary => ({ ...row, examOnly: examOnly === 1 })
type QuestionRow = { id: string; position: number; item: string; imageId: string | null; imageDescription: string | null; total: number }

const examFields = `e.id, e.collection_id AS collectionId, e.draft, e.revision, e.published_revision AS publishedRevision, ${examQuestions('e.draft', 'e.collection_id')} AS questionCount`
type ExamRow = Omit<ExamSummary, 'title' | 'minutes' | 'passPercent'> & { draft: string }
const savedExam = ({ draft, ...row }: ExamRow): SavedExam => ({ ...row, ...JSON.parse(draft) as ExamInput })
const examSummary = (row: ExamRow): ExamSummary => (({ sections: _sections, ...summary }) => summary)(savedExam(row))

/** An organization's collections, with their practice sets and exams, as their staff write and publish them. */
export class ContentRepository extends ScopedRepository {
  /** The collections of `rows`, each with what the staff member may do in it. */
  private async withAccess(rows: CollectionRow[]): Promise<ManagedCollection[]> {
    const held = await capabilities(this.scope, rows.map(row => row.id))
    return rows.map(row => ({ ...row, hasPublishedContent: row.hasPublishedContent === 1, can: held.get(row.id) ?? [] }))
  }

  /** A page of the collections whose content the staff member may read, by title. */
  async collections(cursor: SortCursor | null): Promise<ManagedCollectionPage> {
    const { results } = await this.prepare(`SELECT ${collectionFields} FROM collections c WHERE c.organization_id = ?1 AND ${allowed('content.read', 'c.id')}
      AND ${cursor ? '(c.title COLLATE NOCASE, c.id) > (?3, ?4)' : '1'} ORDER BY c.title COLLATE NOCASE, c.id LIMIT ${pageLimits.managerCollections + 1}`, ...cursor ?? []).all<CollectionRow>()
    const { page, last } = pageOf(results, pageLimits.managerCollections)
    return { collections: await this.withAccess(page), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  async collection(id: string): Promise<ManagedCollection | null> {
    const row = await this.prepare(`SELECT ${collectionFields} FROM collections c WHERE c.organization_id = ?1 AND c.id = ?3 AND ${allowed('content.read', '?3')}`, id).first<CollectionRow>()
    return row && (await this.withAccess([row]))[0]!
  }

  /** The collections the session may save content into, for a page that does (Generate). */
  async writable(): Promise<WritableCollection[]> {
    return (await this.prepare(`SELECT c.id, c.title FROM collections c WHERE c.organization_id = ?1 AND ${allowed('content.write', 'c.id')}
      ORDER BY c.title COLLATE NOCASE, c.id LIMIT ${pageLimits.writableCollections}`).all<WritableCollection>()).results
  }

  async createCollection(title: string) {
    const id = newId()
    const [, created] = await this.db.batch([
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'collection', ?1 WHERE ${allowed('content.write', '?1')}`, id),
      this.prepare('INSERT INTO collections (organization_id, id, title) SELECT ?1, id, ?4 FROM resources WHERE organization_id = ?1 AND id = ?3 RETURNING id', id, title),
      this.audit({ action: 'collection.created', target: id, detail: { title } }),
    ])
    return created!.results.length ? this.collection(id) : null
  }

  async renameCollection(id: string, title: string, revision: number) {
    const [, renamed] = await this.db.batch([
      this.audit({ action: 'collection.renamed', target: id, detail: new AuditSql("json_object('title', ?5, 'before', c.title)") },
        { from: 'collections c', sql: `c.organization_id = ?1 AND c.id = ?3 AND c.revision = ?4 AND ${allowed('content.write', '?3')}`, args: [id, revision, title] }),
      this.prepare('UPDATE collections SET title = ?4, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND changes() = 1 RETURNING id', id, title),
    ])
    return renamed!.results.length ? this.collection(id) : null
  }

  /** Changes what someone who can see but not open an item of the collection is told, by staff who decide who learns from it. */
  async setPaidNote(id: string, note: string, revision: number) {
    const [saved] = await this.db.batch([
      this.prepare(`UPDATE collections SET paid_note = ?4, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND revision = ?5 AND ${allowed('content.audience.write', '?3')} RETURNING id`, id, note, revision),
      this.audit({ action: 'collection.paid_note_changed', target: id }),
    ])
    return saved!.results.length ? this.collection(id) : null
  }

  /** Opens a collection to its learners, once it has something published, or archives it, which closes it to them. */
  async setPublished(id: string, published: boolean, revision: number) {
    const [saved] = await this.db.batch([
      this.prepare(`UPDATE collections SET ${published ? 'published_at = COALESCE(published_at, ?5), archived_at = NULL' : 'archived_at = ?5'}, revision = revision + 1
        WHERE organization_id = ?1 AND id = ?3 AND revision = ?4 AND ${published ? `(published_at IS NULL OR archived_at IS NOT NULL) AND ${hasContent('?3')}` : 'published_at IS NOT NULL AND archived_at IS NULL'}
          AND ${allowed('content.publish', '?3')} RETURNING id`, id, revision, Date.now()),
      this.audit({ action: published ? 'collection.published' : 'collection.archived', target: id }),
    ])
    return saved!.results.length ? this.collection(id) : null
  }

  async practiceSets(collection: string): Promise<PracticeSetSummary[]> {
    const { results } = await this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.collection_id = ?3 AND ${allowed('content.read', 'd.id')}
      ORDER BY d.title COLLATE NOCASE, d.id`, collection).all<SetRow>()
    return results.map(setSummary)
  }

  /**
   * A practice set's draft and the page of its questions, in order, after `cursor` (a question's position and id): at most
   * `pageLimits.practiceSetQuestions`, fewer once the page holds `pageLimits.practiceSetBytes` of them.
   */
  async practiceSet(id: string, cursor: KeysetCursor | null): Promise<PracticeSetPage | null> {
    // Each row says the bytes of the items before it on the page (`before`) and how many rows follow the cursor (`total`).
    const [summary, rows] = await this.db.batch([
      this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND ${allowed('content.read', '?3')}`, id),
      this.prepare(`SELECT id, position, item, imageId, imageDescription, total FROM (
          SELECT q.id, q.position, q.item, q.image_id AS imageId, q.image_description AS imageDescription, COUNT(*) OVER () AS total,
            SUM(length(CAST(q.item AS BLOB))) OVER (ORDER BY q.position, q.id) - length(CAST(q.item AS BLOB)) AS before
          FROM practice_set_questions q WHERE q.organization_id = ?1 AND q.practice_set_id = ?3 AND ${allowed('content.read', '?3')}
            AND (?4 IS NULL OR (q.position, q.id) > (?4, ?5)) ORDER BY q.position, q.id LIMIT ${pageLimits.practiceSetQuestions})
        WHERE before < ${pageLimits.practiceSetBytes} ORDER BY position, id`, id, cursor?.time ?? null, cursor?.id ?? null),
    ])
    const row = summary!.results[0] as SetRow | undefined
    if (!row) return null
    const page = rows!.results as QuestionRow[]
    const last = page.length && page[0]!.total > page.length ? page.at(-1) : undefined
    return {
      practiceSet: setSummary(row),
      questions: page.map(({ id: question, item, imageId, imageDescription }): Question => ({ id: question, item: JSON.parse(item), ...imageId !== null && { image: { id: imageId, description: imageDescription! } } })),
      nextCursor: last ? cursorOf(last.position, last.id) : null,
    }
  }

  /**
   * Saves one request of a practice set's save (`PracticeSetBatch`): creates the draft (`revision` null) or advances it
   * from `revision`, with its title and whether it is for exams only, and applies the request's changes to its question
   * rows, keeping each question's view and search terms. Every image a question names must be uploaded to the collection.
   */
  async savePracticeSet(id: string, { collectionId, title, examOnly, revision, questions, moved, removed }: PracticeSetBatch): Promise<PracticeSetSummary | null> {
    const token = newId()
    const rows = JSON.stringify(questions.map(({ id: question, position, item, image }) => {
      const view = itemView(item)
      return { id: question, position, item, view, terms: questionTerms(view), imageId: image?.id ?? null, imageDescription: image?.description ?? null }
    }))
    const imagesUploaded = (from: string) => `NOT EXISTS (SELECT 1 FROM json_each(${from}) j WHERE json_extract(j.value, '$.imageId') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM question_images i WHERE i.organization_id = ?1 AND i.id = json_extract(j.value, '$.imageId') AND i.collection_id = ?4))`
    const write = revision === null ? [
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'set', c.id FROM collections c WHERE c.organization_id = ?1 AND c.id = ?4
        AND ${allowed('content.write', '?4')} AND ${imagesUploaded('?5')} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, collectionId, rows),
      this.prepare(`INSERT INTO practice_sets (organization_id, id, collection_id, title, exam_only, write_token) SELECT ?1, ?3, ?4, ?5, ?6, ?7 WHERE changes() = 1`, id, collectionId, title, Number(examOnly), token),
    ] : [
      this.prepare(`UPDATE practice_sets SET title = ?6, exam_only = ?7, write_token = ?8, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND collection_id = ?4 AND revision = ?9
        AND ${imagesUploaded('?5')} AND ${allowed('content.write', '?3')}`, id, collectionId, rows, title, Number(examOnly), token, revision),
    ]
    // This request's own write succeeded: ?3 the set and ?4 the token it wrote.
    const written = 'EXISTS (SELECT 1 FROM practice_sets WHERE organization_id = ?1 AND id = ?3 AND write_token = ?4)'
    const field = (name: string) => `json_extract(j.value, '$.${name}')`
    const results = await this.db.batch([
      ...write,
      this.audit({ action: revision === null ? 'practice_set.created' : 'practice_set.updated', target: id }, { sql: written, args: [id, token] }),
      this.prepare(`INSERT INTO practice_set_questions (organization_id, practice_set_id, id, position, item, view, terms, image_id, image_description)
        SELECT ?1, ?3, ${['id', 'position', 'item', 'view', 'terms', 'imageId', 'imageDescription'].map(field).join(', ')} FROM json_each(?5) j WHERE ${written}
        ON CONFLICT (organization_id, practice_set_id, id) DO UPDATE SET position = excluded.position, item = excluded.item, view = excluded.view,
          terms = excluded.terms, image_id = excluded.image_id, image_description = excluded.image_description`, id, token, rows),
      this.prepare(`UPDATE practice_set_questions SET position = ${field('position')} FROM json_each(?5) j
        WHERE practice_set_questions.organization_id = ?1 AND practice_set_questions.practice_set_id = ?3 AND practice_set_questions.id = ${field('id')} AND ${written}`, id, token, JSON.stringify(moved)),
      this.prepare(`DELETE FROM practice_set_questions WHERE organization_id = ?1 AND practice_set_id = ?3 AND id IN (SELECT value FROM json_each(?5)) AND ${written}`, id, token, JSON.stringify(removed)),
      this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND d.write_token = ?4`, id, token),
    ])
    const saved = results.at(-1)!.results[0] as SetRow | undefined
    return saved ? setSummary(saved) : null
  }

  /**
   * Publishes a practice set's draft at `revision`, which holds a question, as its next release: copies each question's
   * view for learners with its search terms, after the set's title, and its whole item as its answer key, and keeps
   * whether the set is for exams only.
   */
  async publishPracticeSet(id: string, revision: number): Promise<PracticeSetSummary | null> {
    const token = newId()
    // The draft at `revision` never changes, so the title read here is the one the batch publishes.
    const title = await this.prepare(`SELECT title FROM practice_sets WHERE organization_id = ?1 AND id = ?3 AND revision = ?4 AND ${allowed('content.publish', '?3')}`, id, revision).first<string>('title')
    if (title === null) return null
    const released = 'FROM catalog_releases r JOIN practice_set_questions q ON q.organization_id = ?1 AND q.practice_set_id = r.practice_set_id WHERE r.organization_id = ?1 AND r.publication_id = ?3'
    const results = await this.db.batch([
      this.prepare(`INSERT INTO catalog_releases (organization_id, practice_set_id, version, title, exam_only, publication_id)
        SELECT ?1, d.id, COALESCE((SELECT MAX(version) FROM catalog_releases WHERE organization_id = ?1 AND practice_set_id = d.id), 0) + 1, d.title, d.exam_only, ?5
        FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND d.revision = ?4 AND d.published_revision IS NOT d.revision
          AND EXISTS (SELECT 1 FROM practice_set_questions WHERE organization_id = ?1 AND practice_set_id = d.id) AND ${allowed('content.publish', '?3')}`, id, revision, token),
      this.audit({ action: 'practice_set.published', target: id, detail: { revision } }),
      this.prepare(`INSERT INTO catalog_questions (organization_id, practice_set_id, version, id, position, item, image_id, image_description, terms)
        SELECT ?1, r.practice_set_id, r.version, q.id, ROW_NUMBER() OVER (ORDER BY q.position, q.id) - 1, q.view, q.image_id, q.image_description, ${releasedTerms('?4', 'q.terms')} ${released}`,
      token, `${organizationTerm(this.scope.organization)} ${searchTerms(title)}`),
      this.prepare(`INSERT INTO catalog_answer_keys (organization_id, practice_set_id, version, question_id, item) SELECT ?1, r.practice_set_id, r.version, q.id, q.item ${released}`, token),
      this.prepare(`UPDATE practice_sets SET published_revision = revision WHERE organization_id = ?1 AND id = ?3 AND EXISTS (SELECT 1 FROM catalog_releases WHERE organization_id = ?1 AND publication_id = ?4)`, id, token),
      this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND EXISTS (SELECT 1 FROM catalog_releases WHERE organization_id = ?1 AND publication_id = ?4)`, id, token),
    ])
    const saved = results.at(-1)!.results[0] as SetRow | undefined
    return saved ? setSummary(saved) : null
  }

  /** A collection's exams, and the released practice sets of the collection they can draw from, exam-only sets among them. */
  async exams(collection: string): Promise<{ exams: ExamSummary[]; sets: ExamSetChoice[] }> {
    const [exams, sets] = await this.db.batch([
      this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.collection_id = ?3 AND ${allowed('content.read', 'e.id')}
        ORDER BY json_extract(e.draft, '$.title') COLLATE NOCASE, e.id`, collection),
      this.prepare(`SELECT r.practice_set_id AS id, r.title, ${releaseQuestions('r')} AS questionCount, r.exam_only AS examOnly FROM practice_sets d
        JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND ${newestRelease('r')}
        WHERE d.organization_id = ?1 AND d.collection_id = ?3 AND ${allowed('content.read', 'd.id')} ORDER BY r.title COLLATE NOCASE, d.id`, collection),
    ])
    return {
      exams: (exams!.results as ExamRow[]).map(examSummary),
      sets: (sets!.results as (Omit<ExamSetChoice, 'examOnly'> & { examOnly: number })[]).map(set => ({ ...set, examOnly: set.examOnly === 1 })),
    }
  }

  async exam(id: string): Promise<ExamDraft | null> {
    const row = await this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND ${allowed('content.read', '?3')}`, id).first<ExamRow>()
    return row && (({ questionCount: _count, ...exam }) => exam)(savedExam(row))
  }

  /** Creates an exam (`revision` null) or saves its draft, when every section draws from a released practice set of its collection. */
  async saveExam(id: string, collection: string, input: ExamInput, revision: number | null): Promise<SavedExam | null> {
    const draft = JSON.stringify(input)
    const audit = this.audit({ action: revision === null ? 'exam.created' : 'exam.updated', target: id })
    const results = await this.db.batch([
      ...revision === null ? [
        this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'exam', c.id FROM collections c WHERE c.organization_id = ?1 AND c.id = ?4
          AND ${allowed('content.write', '?4')} AND ${sectionsReleased('?5', '?4')} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, collection, draft),
        this.prepare('INSERT INTO collection_exams (organization_id, id, collection_id, draft) SELECT ?1, ?3, ?4, ?5 WHERE changes() = 1', id, collection, draft),
      ] : [
        this.prepare(`UPDATE collection_exams SET draft = ?5, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND collection_id = ?4 AND revision = ?6
          AND ${sectionsReleased('?5', '?4')} AND ${allowed('content.write', '?3')}`, id, collection, draft, revision),
      ],
      audit,
      this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND changes() = 1`, id),
    ])
    const saved = results.at(-1)!.results[0] as ExamRow | undefined
    return saved ? savedExam(saved) : null
  }

  /** Publishes an exam's draft at `revision` for learners to take, or withdraws it; attempts under way keep their terms. */
  async setExamPublished(id: string, published: boolean, revision: number): Promise<ExamSummary | null> {
    const results = await this.db.batch([
      this.prepare(`UPDATE collection_exams SET publication = ${published ? 'draft' : 'NULL'}, published_revision = ${published ? 'revision' : 'NULL'} WHERE organization_id = ?1 AND id = ?3 AND revision = ?4
        AND ${published ? `published_revision IS NOT revision AND ${sectionsReleased('collection_exams.draft', 'collection_exams.collection_id')}` : 'published_revision IS NOT NULL'} AND ${allowed('content.publish', '?3')}`, id, revision),
      this.audit({ action: published ? 'exam.published' : 'exam.withdrawn', target: id, detail: { revision } }),
      this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND changes() = 1`, id),
    ])
    const saved = results.at(-1)!.results[0] as ExamRow | undefined
    return saved ? examSummary(saved) : null
  }
}
