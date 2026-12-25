import {
  itemView, newId, pageLimits, type CollectionDetail, type CollectionList, type ContentState, type ExamDraft, type ExamInput, type ExamSummary, type ItemPage, type ManagedCollection, type Permission,
  type PracticeSetBatch, type PracticeSetPage, type PracticeSetSummary, type Problem, type Question, type Subject,
} from '@testready/shared'
import { authored, lastChange, stateOf } from '../access/authored'
import { ScopedRepository } from '../access/repository'
import { kindOf, resourceName } from '../access/names'
import { allowed, learnersAt } from '../access/rule'
import { organizationTerm, questionTerms, releasedTerms, searchTerms } from '../catalog/material-text'
import { subjects } from '../catalog/courses'
import { examQuestions, sectionsInCollection, sectionsReleased } from '../catalog/releases'
import { AuditSql } from '../platform/audit'
import { pageOf } from '../platform/http'
import { cursorOf, sortCursorOf, type KeysetCursor, type SortCursor } from '../platform/request'

/** What staff say of a course: its name, what it is about, and the subject it is in. */
export interface CourseDetails { title: string; summary: string; subjectId: string | null }
/** `subject` (a SQL expression) is one of the organization's subjects, or none. */
const ownSubject = (subject: string) => `(${subject} IS NULL OR ${subject} IN (SELECT id FROM ${subjects}))`

type Read<T> = Omit<T, 'state' | 'changed' | 'can'> & { changed: string | null }
type CollectionRow = Read<ManagedCollection> & { status: ContentState }
/** The session works on collection `collection`: on what is in it, one of its learnings, or who learns from it. */
const staffOf = (collection: string) => `(${allowed('content.read', collection)} OR ${allowed('content.audience.write', collection)}
  OR EXISTS (SELECT 1 FROM learnings theirs WHERE theirs.organization_id = ?1 AND theirs.collection_id = ${collection} AND theirs.owner_id IS NULL AND ${allowed('content.read', 'theirs.id')}))`
const collectionFields = `c.id, c.title, c.summary, c.subject_id AS subjectId, c.access_note AS accessNote, c.revision, ${lastChange('c.id')} AS changed,
  (SELECT COUNT(*) FROM lecture_reviews waiting JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = waiting.lecture_id
    JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id WHERE waiting.organization_id = ?1 AND waiting.outcome IS NULL AND g.collection_id = c.id) AS reviews,
  CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'draft' END AS status`

const setFields = `d.id, d.collection_id AS collectionId, d.title, d.exam_only AS examOnly, d.revision, d.published_revision AS publishedRevision, ${lastChange('d.id')} AS changed,
  (SELECT COUNT(*) FROM practice_set_questions q WHERE q.organization_id = ?1 AND q.practice_set_id = d.id) AS questionCount`
type SetRow = Omit<Read<PracticeSetSummary>, 'examOnly'> & { examOnly: number }
type QuestionRow = { id: string; position: number; item: string; imageId: string | null; imageDescription: string | null; total: number }

const examFields = `e.id, e.collection_id AS collectionId, e.draft, e.revision, e.published_revision AS publishedRevision, ${lastChange('e.id')} AS changed, ${examQuestions('e.draft', 'e.collection_id')} AS questionCount`
type ExamRow = Omit<Read<ExamDraft>, keyof ExamInput> & { draft: string }

/** An organization's collections, with their practice sets and exams, as their staff write and publish them. */
export class ContentRepository extends ScopedRepository {
  private async collectionsOf(rows: CollectionRow[]): Promise<ManagedCollection[]> {
    return (await authored(this.scope, rows, row => row.status)).map(({ status: _status, ...collection }) => collection)
  }

  private async setsOf(rows: SetRow[]): Promise<PracticeSetSummary[]> {
    return (await authored(this.scope, rows, stateOf)).map(set => ({ ...set, examOnly: set.examOnly === 1 }))
  }

  private async examsOf(rows: ExamRow[]): Promise<ExamDraft[]> {
    return (await authored(this.scope, rows, stateOf)).map(({ draft, ...exam }) => ({ ...exam, ...JSON.parse(draft) as ExamInput }))
  }

  private subjectsRead() { return this.prepare(`SELECT id, name FROM ${subjects} WHERE ?2 IS NOT NULL`) }

  /** A page of the collections the staff member works on, by title, or only those they hold `permission` in. */
  async collections(cursor: SortCursor | null, permission: Permission | null): Promise<CollectionList> {
    const [rows, named] = await this.db.batch([this.prepare(`SELECT ${collectionFields} FROM collections c WHERE c.organization_id = ?1 AND ${permission ? allowed(permission, 'c.id') : staffOf('c.id')}
      AND ${cursor ? '(c.title COLLATE NOCASE, c.id) > (?3, ?4)' : '1'} ORDER BY c.title COLLATE NOCASE, c.id LIMIT ${pageLimits.managerCollections + 1}`, ...cursor ?? []), this.subjectsRead()])
    const { page, last } = pageOf(rows!.results as CollectionRow[], pageLimits.managerCollections)
    return { items: await this.collectionsOf(page), nextCursor: last ? sortCursorOf(last.title, last.id) : null, subjects: named!.results as Subject[] }
  }

  /** A collection as its own page opens. */
  async collection(id: string): Promise<CollectionDetail | null> {
    const held = (table: string, more = '') => `(SELECT COUNT(*) FROM ${table} WHERE organization_id = ?1 AND collection_id = c.id${more})`
    const [found, named] = await this.db.batch([this.prepare(`SELECT ${collectionFields}, ${learnersAt('c.id')} AS learners, json_object('learnings', ${held('learnings', ' AND owner_id IS NULL')},
        'practiceSets', ${held('practice_sets')}, 'exams', ${held('collection_exams')}, 'materials', ${held('materials', ' AND draft IS NOT NULL')}) AS counts
      FROM collections c WHERE c.organization_id = ?1 AND c.id = ?3 AND ${staffOf('?3')}`, id), this.subjectsRead()])
    const row = found!.results[0] as (CollectionRow & { learners: number; counts: string }) | undefined
    if (!row) return null
    const { learners, counts, ...summary } = row
    return { ...(await this.collectionsOf([summary]))[0]!, learners, counts: JSON.parse(counts) as CollectionDetail['counts'], subjects: named!.results as Subject[] }
  }

  async createCollection({ title, summary, subjectId }: CourseDetails) {
    const id = newId()
    const [, created] = await this.db.batch([
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'collection', ?1 WHERE ${allowed('content.write', '?1')} AND ${ownSubject('?4')}`, id, subjectId),
      this.prepare('INSERT INTO collections (organization_id, id, title, summary, subject_id) SELECT ?1, id, ?4, ?5, ?6 FROM resources WHERE organization_id = ?1 AND id = ?3 RETURNING id', id, title, summary, subjectId),
      this.audit({ action: 'collection.created', target: id, detail: { title } }),
    ])
    return created!.results.length ? this.collection(id) : null
  }

  /** Saves what a course is called and about. */
  async describeCollection(id: string, { title, summary, subjectId }: CourseDetails, revision: number) {
    const [, saved] = await this.db.batch([
      this.audit({ action: 'collection.changed', target: id, detail: new AuditSql("json_object('title', ?5, 'before', c.title)") },
        { from: 'collections c', sql: `c.organization_id = ?1 AND c.id = ?3 AND c.revision = ?4 AND ${allowed('content.write', '?3')} AND ${ownSubject('?6')}`, args: [id, revision, title, subjectId] }),
      this.prepare('UPDATE collections SET title = ?4, summary = ?5, subject_id = ?6, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND changes() = 1 RETURNING id', id, title, summary, subjectId),
    ])
    return saved!.results.length ? this.collection(id) : null
  }

  /** Changes what someone who can see but not open an item of the collection is told, by staff who decide who learns from it. */
  async setPaidNote(id: string, note: string, revision: number) {
    const [saved] = await this.db.batch([
      this.prepare(`UPDATE collections SET access_note = ?4, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND revision = ?5 AND ${allowed('content.audience.write', '?3')} RETURNING id`, id, note, revision),
      this.audit({ action: 'collection.access_note_changed', target: id }),
    ])
    return saved!.results.length ? this.collection(id) : null
  }

  /** Opens a collection to its learners, or closes it to them; one that is so already stays. The collection, or null when it is not theirs to open. */
  async setOpen(id: string, open: boolean) {
    await this.db.batch([
      this.prepare(`UPDATE collections SET ${open ? 'published_at = COALESCE(published_at, ?4), archived_at = NULL' : 'archived_at = ?4'}
        WHERE organization_id = ?1 AND id = ?3 AND ${open ? '(published_at IS NULL OR archived_at IS NOT NULL)' : 'published_at IS NOT NULL AND archived_at IS NULL'} AND ${allowed('content.publish', '?3')}`, id, Date.now()),
      this.audit({ action: open ? 'collection.published' : 'collection.archived', target: id }),
    ])
    return this.collection(id)
  }

  /** A page of a collection's practice sets, by title. */
  async practiceSets(collection: string, cursor: SortCursor | null): Promise<ItemPage<PracticeSetSummary>> {
    const { results } = await this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.collection_id = ?3 AND ${allowed('content.read', 'd.id')}
      AND ${cursor ? '(d.title COLLATE NOCASE, d.id) > (?4, ?5)' : '1'} ORDER BY d.title COLLATE NOCASE, d.id LIMIT ${pageLimits.practiceSets + 1}`, collection, ...cursor ?? []).all<SetRow>()
    const { page, last } = pageOf(results, pageLimits.practiceSets)
    return { items: await this.setsOf(page), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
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
      practiceSet: (await this.setsOf([row]))[0]!,
      items: page.map(({ id: question, item, imageId, imageDescription }): Question => ({ id: question, item: JSON.parse(item), ...imageId !== null && { image: { id: imageId, description: imageDescription! } } })),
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
    return saved ? (await this.setsOf([saved]))[0]! : null
  }

  /** A practice set as its collection lists it. */
  async practiceSetSummary(id: string) {
    const row = await this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND ${allowed('content.read', '?3')}`, id).first<SetRow>()
    return row && (await this.setsOf([row]))[0]!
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
      this.prepare(`INSERT INTO catalog_releases (organization_id, practice_set_id, version, title, exam_only, publication_id, question_count, judged)
        SELECT ?1, d.id, COALESCE((SELECT MAX(version) FROM catalog_releases WHERE organization_id = ?1 AND practice_set_id = d.id), 0) + 1, d.title, d.exam_only, ?5, asked.questions, asked.judged
        FROM practice_sets d JOIN (SELECT COUNT(*) AS questions, MAX(json_extract(item, '$.interaction.kind') = 'extendedText') AS judged
            FROM practice_set_questions WHERE organization_id = ?1 AND practice_set_id = ?3) asked ON asked.questions > 0
        WHERE d.organization_id = ?1 AND d.id = ?3 AND d.revision = ?4 AND d.published_revision IS NOT d.revision AND ${allowed('content.publish', '?3')}`, id, revision, token),
      this.audit({ action: 'practice_set.published', target: id, detail: { revision } }),
      this.prepare(`INSERT INTO catalog_questions (organization_id, practice_set_id, version, id, position, item, image_id, image_description, terms)
        SELECT ?1, r.practice_set_id, r.version, q.id, ROW_NUMBER() OVER (ORDER BY q.position, q.id) - 1, q.view, q.image_id, q.image_description, ${releasedTerms('?4', 'q.terms')} ${released}`,
      token, `${organizationTerm(this.scope.organization)} ${searchTerms(title)}`),
      this.prepare(`INSERT INTO catalog_answer_keys (organization_id, practice_set_id, version, question_id, item) SELECT ?1, r.practice_set_id, r.version, q.id, q.item ${released}`, token),
      this.prepare(`UPDATE practice_sets SET published_revision = revision WHERE organization_id = ?1 AND id = ?3 AND EXISTS (SELECT 1 FROM catalog_releases WHERE organization_id = ?1 AND publication_id = ?4)`, id, token),
      this.prepare(`SELECT ${setFields} FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND EXISTS (SELECT 1 FROM catalog_releases WHERE organization_id = ?1 AND publication_id = ?4)`, id, token),
    ])
    const saved = results.at(-1)!.results[0] as SetRow | undefined
    return saved ? (await this.setsOf([saved]))[0]! : null
  }

  /** A page of a collection's exams, by title. */
  async exams(collection: string, cursor: SortCursor | null): Promise<ItemPage<ExamSummary>> {
    const title = "json_extract(e.draft, '$.title') COLLATE NOCASE"
    const { results } = await this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.collection_id = ?3 AND ${allowed('content.read', 'e.id')}
      AND ${cursor ? `(${title}, e.id) > (?4, ?5)` : '1'} ORDER BY ${title}, e.id LIMIT ${pageLimits.exams + 1}`, collection, ...cursor ?? []).all<ExamRow>()
    const { page, last } = pageOf(await this.examsOf(results), pageLimits.exams)
    return { items: page.map(({ sections: _sections, ...summary }) => summary), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  async exam(id: string): Promise<ExamDraft | null> {
    const row = await this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND ${allowed('content.read', '?3')}`, id).first<ExamRow>()
    return row && (await this.examsOf([row]))[0]!
  }

  /** Creates an exam (`revision` null) or saves its draft, when every section names a practice set of its collection. */
  async saveExam(id: string, collection: string, input: ExamInput, revision: number | null): Promise<ExamDraft | null> {
    const draft = JSON.stringify(input)
    const audit = this.audit({ action: revision === null ? 'exam.created' : 'exam.updated', target: id })
    const results = await this.db.batch([
      ...revision === null ? [
        this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'exam', c.id FROM collections c WHERE c.organization_id = ?1 AND c.id = ?4
          AND ${allowed('content.write', '?4')} AND ${sectionsInCollection('?5', '?4')} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, collection, draft),
        this.prepare('INSERT INTO collection_exams (organization_id, id, collection_id, draft) SELECT ?1, ?3, ?4, ?5 WHERE changes() = 1', id, collection, draft),
      ] : [
        this.prepare(`UPDATE collection_exams SET draft = ?5, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND collection_id = ?4 AND revision = ?6
          AND ${sectionsInCollection('?5', '?4')} AND ${allowed('content.write', '?3')}`, id, collection, draft, revision),
      ],
      audit,
      this.prepare(`SELECT ${examFields} FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND changes() = 1`, id),
    ])
    const saved = results.at(-1)!.results[0] as ExamRow | undefined
    return saved ? (await this.examsOf([saved]))[0]! : null
  }

  /** Publishes an exam's draft at `revision`, once every set it draws from is released. Null when nothing was published. */
  async publishExam(id: string, revision: number) {
    const [published] = await this.db.batch([
      this.prepare(`UPDATE collection_exams SET publication = draft, published_revision = revision WHERE organization_id = ?1 AND id = ?3 AND revision = ?4 AND published_revision IS NOT revision
        AND ${sectionsReleased('collection_exams.draft', 'collection_exams.collection_id')} AND ${allowed('content.publish', '?3')} RETURNING id`, id, revision),
      this.audit({ action: 'exam.published', target: id, detail: { revision } }),
    ])
    return published!.results.length ? this.exam(id) : null
  }

  /** The practice sets that keep an exam from going live, as they are not released. */
  async examProblems(id: string): Promise<Problem[]> {
    const { results } = await this.prepare(`SELECT d.id, d.title FROM collection_exams e JOIN json_each(e.draft, '$.sections') section
        JOIN practice_sets d ON d.organization_id = ?1 AND d.id = json_extract(section.value, '$.setId') AND d.published_revision IS NULL
      WHERE e.organization_id = ?1 AND e.id = ?3 AND ${allowed('content.read', '?3')} ORDER BY section.key`, id).all<{ id: string; title: string }>()
    return results.map(set => ({ code: 'set_not_released', item: { kind: 'set', ...set } }))
  }

  /** Withdraws an exam learners could take; attempts under way keep their terms. The exam, or null when it is not theirs to read. */
  async withdrawExam(id: string) {
    await this.db.batch([
      this.prepare(`UPDATE collection_exams SET publication = NULL, published_revision = NULL WHERE organization_id = ?1 AND id = ?3 AND published_revision IS NOT NULL AND ${allowed('content.publish', '?3')}`, id),
      this.audit({ action: 'exam.withdrawn', target: id, detail: new AuditSql("(SELECT json_object('revision', revision) FROM collection_exams WHERE organization_id = ?1 AND id = ?3)") }, { sql: 'changes() > 0', args: [id] }),
    ])
    return this.exam(id)
  }

  /**
   * Deletes `id`, a course or something in one, that learners do not see. A course goes once it is empty, a practice set
   * while it was never published and no exam asks for its questions, and an exam while nobody took it. Whether it did.
   */
  async remove(kind: 'collection' | 'set' | 'exam' | 'material', id: string) {
    const never = {
      collection: 'EXISTS (SELECT 1 FROM collections c WHERE c.organization_id = ?1 AND c.id = ?3 AND c.published_at IS NULL AND c.archived_at IS NULL)',
      set: `EXISTS (SELECT 1 FROM practice_sets d WHERE d.organization_id = ?1 AND d.id = ?3 AND d.published_revision IS NULL AND NOT EXISTS (SELECT 1 FROM collection_exams e, json_each(e.draft, '$.sections') asked
        WHERE e.organization_id = ?1 AND e.collection_id = d.collection_id AND json_extract(asked.value, '$.setId') = d.id))`,
      exam: 'EXISTS (SELECT 1 FROM collection_exams e WHERE e.organization_id = ?1 AND e.id = ?3 AND e.published_revision IS NULL AND NOT EXISTS (SELECT 1 FROM attempts WHERE organization_id = ?1 AND exam_id = ?3))',
      material: 'EXISTS (SELECT 1 FROM materials m WHERE m.organization_id = ?1 AND m.id = ?3 AND m.collection_id IS NOT NULL AND m.published_revision IS NULL)',
    }[kind]
    const may = `item.organization_id = ?1 AND item.id = ?3 AND item.kind = '${kind}' AND ${allowed('content.write', '?3')} AND ${never} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND parent_id = ?3)`
    const action = ({ collection: 'collection.deleted', set: 'practice_set.deleted', exam: 'exam.deleted', material: 'material.deleted' } as const)[kind]
    const [, gone] = await this.db.batch([
      this.audit({ action, target: id, detail: new AuditSql(`json_object('title', ${resourceName('?3', kindOf('?3'))})`) }, { from: 'resources item', sql: may, args: [id] }),
      this.prepare(`DELETE FROM resources AS item WHERE ${may} RETURNING id`, id),
    ])
    return gone!.results.length > 0
  }
}
