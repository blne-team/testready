import type {
  CatalogVersion, LearningInput, LearningWorkspace, LectureChange, LectureInput, LectureStatusChange, ManagedLearning, ManagedLearningPage, MaterialFile,
  MaterialSectionPage, ModuleInput, ReleaseQuestionPage, SyllabusChange, SyllabusOrder, TutorGuideDraft,
} from '@testready/shared'
import { newId, pageLimits, type QuotaUse } from '@testready/shared'
import { collectionAccess, collectionStaffAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { quotaOf, quotaUse } from '../platform/quotas'
import { bytePage, bytePageOf, pageOf } from '../platform/http'
import { afterCursor, sortCursor, sortCursorOf, type SortCursor } from '../platform/request'
import { latestRelease, practisedRelease } from '../catalog/repository'
import { referencedSection, sectionRows } from '../catalog/materials'
import {
  appended, author, AuthoringStore, authoredLecture, authoredModule, citable, lectureFields, lectureOrder, lectureReady,
  learningDraft, learningFields, learningOfItem, moduleFields, moduleOrder, ofKind, publication, publishedRevision, removable, roles, staffLearning, syllabusLimits, syllabusRoom,
  tables, type Kind, type LearningRow, type LectureRow, type ModuleRow, type Published, type Role,
} from './authoring-store'

/** The order of a collection's staff learnings: by title, then id. */
const collectionLearningOrder = ["json_extract(g.draft, '$.title') COLLATE NOCASE", 'g.id']
/** The `cursor` query value of a page of a collection's staff learnings (`sortCursor`). */
export const collectionLearningCursor = (value: string | undefined) => sortCursor(value, collectionLearningOrder.length)

/** SQL: the learnings of its own the account ?1 keeps, and its quota of them. */
const ownLearnings = '(SELECT COUNT(*) FROM learnings WHERE owner_id = ?1)'
const learningQuota = quotaOf('?1', 'learnings')
/** The account ?1 keeps fewer own learnings than its quota. */
const belowOwnLimit = `${ownLearnings} < ${learningQuota}`

/**
 * Authoring of learnings, their syllabus of modules and lectures, and tutor guides, and publishing. Staff
 * author learnings for their collection's audience: each change is audited, and learners see it once published. A learner
 * with `learning.create` authors learnings of their own, which are private to them and published as they are saved. What
 * lessons themselves are saved by `AuthoringSources`.
 */
export class LearningAuthoring extends AuthoringStore {
  /** The staff learnings of a collection, for its managers. */
  async collectionLearnings(collectionId: string, cursor: SortCursor | null): Promise<ManagedLearningPage> {
    const after = afterCursor(collectionLearningOrder, cursor)
    const { results } = await this.db.prepare(`SELECT g.id, json_extract(g.draft, '$.title') AS title, g.revision,
      ${publishedRevision('learning', 'g')} AS publishedRevision FROM learnings g
      WHERE g.collection_id = ?3 AND g.owner_id IS NULL AND ${author('read')} AND ${after.sql}
      ORDER BY ${collectionLearningOrder.join(', ')} LIMIT ${pageLimits.collectionLearnings + 1}`)
      .bind(...await this.args(), collectionId, ...after.args).all<ManagedLearning>()
    const { page, last } = pageOf(results, pageLimits.collectionLearnings)
    return { learnings: page, nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  /**
   * Creates a learning in a collection. A staff learning (`owned` false) needs content editing rights on the collection;
   * an own learning needs `learning.create`, a collection the author can read, and fewer own learnings than the limit.
   * The author says which: staff who also create learnings of their own choose in the place they start from. Returns the
   * learning, also when a replay finds it already made.
   */
  async createLearning(id: string, collectionId: string, input: LearningInput, owned: boolean) {
    const allowed = owned
      ? `${liveAccount('?1', learningAccess('learning.create'), '?2')} AND ${collectionAccess('?1')} AND ${belowOwnLimit}`
      : liveAccount('?1', collectionStaffAccess('content.write', 'c.id'), '?2')
    const statement = this.db.prepare(`INSERT INTO learnings (id, collection_id, owner_id, draft)
      SELECT ?3, c.id, ${owned ? '?1' : 'NULL'}, ?5 FROM collections c
      WHERE c.id = ?4 AND c.archived_at IS NULL AND ${allowed} AND ${citable('?5', 'c.id')}
      ON CONFLICT DO NOTHING`).bind(...await this.args(), id, collectionId, JSON.stringify(input))
    const { row } = await this.write<LearningRow>(statement, { kind: 'learning', id }, 'learning.created', id, { read: await this.readBack('learning', id) })
    return row ? learningDraft(row) : null
  }

  /** The actor's learnings of their own and their quota, when they may create no more; null otherwise. */
  async atOwnLimit(): Promise<QuotaUse | null> {
    const row = await this.db.prepare(`SELECT ${ownLearnings} AS used, ${learningQuota} AS quota WHERE NOT ${belowOwnLimit}`)
      .bind(this.actor).first<{ used: number; quota: number }>()
    return row && quotaUse(row)
  }

  async saveLearning(id: string, input: LearningInput, revision: number) {
    const statement = this.db.prepare(`UPDATE learnings AS g SET draft = ?4, revision = revision + 1
      WHERE g.id = ?3 AND g.revision = ?5 AND ${author('edit')} AND ${citable('?4')}`)
      .bind(...await this.args(), id, JSON.stringify(input), revision)
    const { changed, row } = await this.write<LearningRow>(statement, { kind: 'learning', id }, 'learning.updated', id, { read: await this.readBack('learning', id) })
    return changed && row ? learningDraft(row) : null
  }

  async workspace(id: string): Promise<LearningWorkspace | null> {
    const args = [...await this.args(), id] as const
    const readable = `g.id = ?3 AND ${author('read')}`
    const can = (Object.keys(roles) as Role[]).filter(role => role !== 'read').map(role => `'${role}', json(CASE WHEN ${author(role)} THEN 'true' ELSE 'false' END)`)
    const [learning, modules, lectures, materials, cited, banks, guide] = await this.db.batch([
      this.db.prepare(`SELECT ${learningFields}, json_object(${can.join(', ')}) AS can FROM learnings g WHERE ${readable}`).bind(...args),
      this.db.prepare(`SELECT ${moduleFields} ${ofKind.module.from} WHERE ${readable} ORDER BY ${moduleOrder}`).bind(...args),
      this.db.prepare(`SELECT ${lectureFields} ${ofKind.lecture.from} WHERE ${readable} ORDER BY ${lectureOrder}`).bind(...args),
      this.db.prepare(`SELECT m.id, m.published_revision AS revision,
        json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
        json_extract(m.publication, '$.file') AS file
        FROM learnings g JOIN materials m ON m.collection_id = g.collection_id
        WHERE ${readable} AND m.published_revision IS NOT NULL ORDER BY title COLLATE NOCASE, m.id`).bind(...args),
      this.db.prepare(`WITH refs AS (
          SELECT ref.value FROM learnings g JOIN json_each(g.draft, '$.references') ref WHERE ${readable}
          UNION SELECT ref.value FROM learnings g JOIN learning_lectures l ON l.learning_id = g.id
            JOIN json_each(l.draft, '$.references') ref WHERE ${readable})
        SELECT m.id AS materialId, m.published_revision AS revision, section.id AS sectionId, section.locator
        FROM refs ref JOIN learnings g ON ${readable} JOIN materials m ON m.collection_id = g.collection_id
          JOIN ${sectionRows} ON ${referencedSection('ref')}`).bind(...args),
      this.db.prepare(`SELECT r.slug, r.version, r.title FROM catalog_releases r JOIN learnings g ON g.collection_id = r.collection_id
        WHERE ${readable} AND ${latestRelease('r')} AND ${practisedRelease('r')} ORDER BY r.title COLLATE NOCASE, r.slug`).bind(...args),
      this.db.prepare(`SELECT guide.instructions, guide.revision, ${publishedRevision('guide', 'guide')} AS publishedRevision
        FROM learning_guides guide JOIN learnings g ON g.id = guide.learning_id WHERE ${readable}`).bind(...args),
    ])
    const row = learning.results[0] as (LearningRow & { can: string }) | undefined
    if (!row) return null
    const { can: permitted, ...draft } = row
    return {
      learning: learningDraft(draft),
      modules: (modules.results as ModuleRow[]).map(authoredModule),
      lectures: (lectures.results as LectureRow[]).map(authoredLecture),
      materials: (materials.results as (Omit<LearningWorkspace['materials'][number], 'file'> & { file: string | null })[])
        .map(material => ({ ...material, file: material.file ? JSON.parse(material.file) as MaterialFile : null })),
      cited: cited.results as LearningWorkspace['cited'],
      banks: banks.results as LearningWorkspace['banks'],
      guide: (guide.results[0] as TutorGuideDraft | undefined) ?? null,
      can: JSON.parse(permitted) as LearningWorkspace['can'],
    }
  }

  /**
   * Publishes or withdraws one item of a staff learning at `revision`, rechecking on publishing what the item names (see
   * `publication`); a lecture is published only once the lecture claims every clip of `narration` (its draft lesson's
   * clips with the site's speech provider, none without one). Returns the item as the editor lists it (a lecture with its
   * learning's modules, whose `removable` it may have changed), or null when nothing changed.
   */
  async setPublished(kind: Published, id: string, revision: number, publish: boolean, narration: readonly string[] = []) {
    const key = kind === 'guide' ? 'learning_id' : 'id'
    const withdrawal = `publication = NULL, published_revision = NULL${kind === 'lecture' ? ', published_module_id = NULL' : ''}`
    const narrated = `NOT EXISTS (SELECT 1 FROM json_each(?5) wanted
      WHERE NOT EXISTS (SELECT 1 FROM lecture_narration n WHERE n.lecture_id = item.id AND n.clip = wanted.value))`
    const statement = this.db.prepare(`UPDATE ${tables[kind]} AS item SET ${publish ? publication[kind].set : withdrawal}
      WHERE item.${key} = ?3 AND item.revision = ?4 AND published_revision ${publish ? 'IS NOT revision' : 'IS NOT NULL'}
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ${learningOfItem(kind, '?3')} AND ${author('publish')} AND (${publish ? publication[kind].ready : '1'}))
        ${kind === 'lecture' && publish ? `AND ${narrated}` : ''}`)
      .bind(...await this.args(), id, revision, ...kind === 'lecture' && publish ? [JSON.stringify(narration)] : [])
    const action = `${kind}.${publish ? 'published' : 'withdrawn'}` as const
    const owner = { kind, id }
    const detail = { revision }
    if (kind === 'guide') {
      const { changed } = await this.write(statement, owner, action, id, { detail })
      const guide = changed && await this.guide(id)
      return guide ? { guide } : null
    }
    if (kind === 'lecture') {
      const { changed, row, also: [modules] } = await this.write<LectureRow>(statement, owner, action, id,
        { detail, read: await this.readBack('lecture', id), also: [await this.learningModules(learningOfItem('lecture', '?3'), id)] })
      return changed && row ? {
        lecture: authoredLecture(row), modules: (modules as ModuleRow[]).map(authoredModule),
      } satisfies LectureStatusChange : null
    }
    const { changed, row } = await this.write<LearningRow | ModuleRow>(statement, owner, action, id, { detail, read: await this.readBack(kind, id) })
    if (!changed || !row) return null
    return kind === 'learning' ? { learning: learningDraft(row as LearningRow) } : { module: authoredModule(row as ModuleRow) }
  }

  /**
   * Deletes a learning, module or lecture with what it holds (a learning's learner boards go with it, and the tutor output
   * kept on them), when `deletable` allows it. Learners' chats about a deleted lecture stay in the learning without an anchor.
   */
  async remove(kind: Kind, id: string) {
    const { from, alias } = ofKind[kind]
    const target = `SELECT ${alias}.id ${from} WHERE ${alias}.id = ?3 AND ${removable(kind)}`
    const args = [...await this.args(), id] as const
    // The audit entry is written first, on the same condition as the delete, since a deleted learning no longer says it was staff's.
    const statements = [
      // An own lecture whose draft moved out of the module but could not be published again (what it names changed) is
      // still published in it: it is withdrawn, since its module goes.
      ...kind === 'module' ? [this.db.prepare(`UPDATE learning_lectures SET publication = NULL, published_revision = NULL, published_module_id = NULL
        WHERE published_module_id IN (${target}) AND module_id <> published_module_id`).bind(...args)] : [],
      auditStatement(this.db, { actor: this.actor, session: args[1], action: `${kind}.deleted` as const, target: id },
        { sql: `EXISTS (${target} AND g.owner_id IS NULL)`, args }),
      this.db.prepare(`DELETE FROM ${tables[kind]} WHERE id IN (${target})`).bind(...args),
    ]
    const results = await this.db.batch(statements)
    return results.at(-1)!.meta.changes > 0
  }

  /**
   * Creates a module, last in the syllabus and within its size limit, or saves one's details at `revision`. Returns the
   * module as the editor lists it, also when a replayed create finds it already made, or null when nothing changed.
   */
  async saveModule(id: string, learningId: string, input: ModuleInput, revision: number | null) {
    const draft = JSON.stringify(input)
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO learning_modules (id, learning_id, draft)
        SELECT ?3, g.id, ${appended('?5', { learning: 'g.id' })} FROM learnings g WHERE g.id = ?4 AND ${author('edit')} AND ${syllabusRoom('1', '0', '?6', '?7')}
        ON CONFLICT DO NOTHING`).bind(...await this.args(), id, learningId, draft, ...syllabusLimits)
      : this.db.prepare(`UPDATE learning_modules AS m SET draft = json_set(?5, '$.position', json_extract(m.draft, '$.position')), revision = revision + 1
          WHERE m.id = ?3 AND m.learning_id = ?4 AND m.revision = ?6
            AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ?4 AND ${author('edit')})`)
        .bind(...await this.args(), id, learningId, draft, revision)
    const { changed, row } = await this.write<ModuleRow>(statement, { kind: 'learning', id: learningId },
      revision === null ? 'module.created' : 'module.updated', id, { read: await this.readBack('module', id) })
    return row && (changed || revision === null) && row.learningId === learningId ? authoredModule(row) : null
  }

  /**
   * Creates a lecture, last in a module of the learning, with no lesson, or saves its details at `revision`, keeping its
   * place and lesson; only `orderSyllabus` moves a lecture. Returns the lecture as the editor lists it with its learning's
   * modules, also when a replayed create finds it already made, or null when nothing changed.
   */
  async saveLecture(id: string, learningId: string, input: LectureInput, place: { moduleId: string } | { revision: number }) {
    const details = JSON.stringify(input)
    const edited = `json_set(?5, '$.position', json_extract(l.draft, '$.position'), '$.lesson', json(json_extract(l.draft, '$.lesson')))`
    const statement = 'moduleId' in place
      ? this.db.prepare(`INSERT INTO learning_lectures (id, learning_id, module_id, draft)
        SELECT ?3, g.id, m.id, json_set(${appended('?6', { module: 'm.id' })}, '$.lesson', NULL)
        FROM learnings g JOIN learning_modules m ON m.learning_id = g.id AND m.id = ?5
        WHERE g.id = ?4 AND ${author('edit')} AND ${lectureReady('?6', '?3')} AND ${syllabusRoom('0', '1', '?7', '?8')}
        ON CONFLICT DO NOTHING`).bind(...await this.args(), id, learningId, place.moduleId, details, ...syllabusLimits)
      : this.db.prepare(`UPDATE learning_lectures AS l SET revision = revision + 1, draft = ${edited}
        WHERE l.id = ?3 AND l.learning_id = ?4 AND l.revision = ?6
          AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ?4 AND ${author('edit')} AND ${lectureReady(edited, 'l.id')})`)
        .bind(...await this.args(), id, learningId, details, place.revision)
    const created = 'moduleId' in place
    const { changed, row, also: [modules] } = await this.write<LectureRow>(statement, { kind: 'learning', id: learningId },
      created ? 'lecture.created' : 'lecture.updated', id,
      { read: await this.readBack('lecture', id), also: [await this.learningModules('?3', learningId)] })
    return row && (changed || created) && row.learningId === learningId
      ? { lecture: authoredLecture(row), modules: (modules as ModuleRow[]).map(authoredModule) } satisfies LectureChange : null
  }

  /**
   * Orders the syllabus: `order` lists every module of the learning and every lecture in the module it is to sit in, each
   * at the revision the author read. In one guarded batch the first statement claims the change with a token of this call
   * when the author may edit the learning and the lists match its modules and lectures exactly at those revisions; every
   * other statement applies only under that claim, so the order saves whole or not at all. An item whose place changes
   * moves to its next revision; a staff learning's learners see the new order once the moved items are published. Returns
   * the whole syllabus as the editor lists it, or null when nothing changed.
   */
  async orderSyllabus(learningId: string, order: SyllabusOrder): Promise<SyllabusChange | null> {
    const token = newId()
    const modules = order.modules.map((module, index) => ({ id: module.id, revision: module.revision, position: index + 1 }))
    const lectures = order.modules.flatMap(module => module.lectures.map((lecture, index) =>
      ({ id: lecture.id, revision: lecture.revision, moduleId: module.id, position: index + 1 })))
    const args = [...await this.args(), learningId, token, JSON.stringify(modules), JSON.stringify(lectures)] as const
    const listed = (table: string, wanted: string) => `(SELECT COUNT(*) FROM ${table} WHERE learning_id = g.id) = json_array_length(${wanted})
      AND NOT EXISTS (SELECT 1 FROM json_each(${wanted}) want WHERE NOT EXISTS (SELECT 1 FROM ${table} item
        WHERE item.learning_id = g.id AND item.id = json_extract(want.value, '$.id') AND item.revision = json_extract(want.value, '$.revision')))`
    const claimed = 'EXISTS (SELECT 1 FROM learnings WHERE id = ?3 AND write_token = ?4)'
    /** The listed place `want` of item `alias`, from the list bound at `list`. */
    const wanted = (alias: string, list: string) => `FROM json_each(${list}) want WHERE json_extract(want.value, '$.id') = ${alias}.id`
    const [claim] = await this.db.batch([
      this.db.prepare(`UPDATE learnings AS g SET write_token = ?4 WHERE g.id = ?3 AND ${author('edit')}
        AND ${listed('learning_modules', '?5')} AND ${listed('learning_lectures', '?6')}`).bind(...args),
      this.db.prepare(`UPDATE learning_modules AS m SET revision = revision + 1,
          draft = json_set(m.draft, '$.position', json_extract(want.value, '$.position'))
        ${wanted('m', '?5')} AND m.learning_id = ?3 AND json_extract(m.draft, '$.position') IS NOT json_extract(want.value, '$.position') AND ${claimed}`).bind(...args.slice(0, 5)),
      this.db.prepare(`UPDATE learning_lectures AS l SET revision = revision + 1, module_id = json_extract(want.value, '$.moduleId'),
          draft = json_set(l.draft, '$.position', json_extract(want.value, '$.position'))
        ${wanted('l', '?6')} AND l.learning_id = ?3 AND (l.module_id IS NOT json_extract(want.value, '$.moduleId')
          OR json_extract(l.draft, '$.position') IS NOT json_extract(want.value, '$.position')) AND ${claimed}`).bind(...args),
      auditStatement(this.db, { actor: this.actor, session: args[1], action: 'learning.syllabus_ordered', target: learningId },
        { sql: `${claimed} AND ${staffLearning('?3')}`, args }),
      ...this.publishOwn('?1', learningId),
    ])
    if (claim!.meta.changes !== 1) return null
    const [modulesRead, lecturesRead] = await this.db.batch([
      await this.learningModules('?3', learningId),
      this.db.prepare(`SELECT ${lectureFields} ${ofKind.lecture.from} WHERE g.id = ?3 AND ${author('read')} ORDER BY ${lectureOrder}`)
        .bind(...await this.args(), learningId),
    ])
    return { modules: (modulesRead!.results as ModuleRow[]).map(authoredModule), lectures: (lecturesRead!.results as LectureRow[]).map(authoredLecture) }
  }

  async guide(learningId: string): Promise<TutorGuideDraft | null> {
    return this.db.prepare(`SELECT guide.instructions, guide.revision, ${publishedRevision('guide', 'guide')} AS publishedRevision
      FROM learning_guides guide JOIN learnings g ON g.id = guide.learning_id WHERE g.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), learningId).first<TutorGuideDraft>()
  }

  /** Creates the learning's tutor guide, or saves it at `revision`; returns the guide, or null when nothing changed. */
  async saveGuide(learningId: string, instructions: string, revision: number | null) {
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO learning_guides (learning_id, instructions)
        SELECT g.id, ?4 FROM learnings g WHERE g.id = ?3 AND ${author('edit')} ON CONFLICT DO NOTHING`)
        .bind(...await this.args(), learningId, instructions)
      : this.db.prepare(`UPDATE learning_guides SET instructions = ?4, revision = revision + 1
        WHERE learning_id = ?3 AND revision = ?5 AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ?3 AND ${author('edit')})`)
        .bind(...await this.args(), learningId, instructions, revision)
    const { changed } = await this.write(statement, { kind: 'learning', id: learningId }, revision === null ? 'guide.created' : 'guide.updated', learningId)
    return changed ? this.guide(learningId) : null
  }

  /**
   * A page of the sections of published material `materialId` of the learning's collection at its published revision
   * `revision`, after position `after` (null for the first page), for citing one; null when the author cannot read the
   * learning or the material is not published at that revision.
   */
  async materialSections(learningId: string, materialId: string, revision: number, after: number | null): Promise<MaterialSectionPage | null> {
    const args = [...await this.args(), learningId, materialId, revision] as const
    const material = `learnings g JOIN materials m ON m.collection_id = g.collection_id`
    const published = `g.id = ?3 AND ${author('read')} AND m.id = ?4 AND m.published_revision = ?5`
    const size = pageLimits.materialSections
    const [found, rows] = await this.db.batch([
      this.db.prepare(`SELECT 1 FROM ${material} WHERE ${published}`).bind(...args),
      this.db.prepare(`SELECT section.id, section.locator, section.page, section.start, section.position FROM ${material}
          JOIN ${sectionRows} ON section.material_id = m.id AND section.revision = m.published_revision
        WHERE ${published} AND section.position > ?6 ORDER BY section.position LIMIT ${size + 1}`).bind(...args, after ?? -1),
    ])
    if (!found!.results.length) return null
    type SectionRow = { id: string; locator: string; page: number | null; start: number | null; position: number }
    const { page, last } = pageOf(rows!.results as SectionRow[], size)
    return {
      sections: page.map(({ page: pdfPage, start, position: _position, ...section }) =>
        ({ ...section, ...(pdfPage !== null && { page: pdfPage }), ...(start !== null && { start }) })),
      nextCursor: last ? String(last.position) : null,
    }
  }

  /**
   * A page of the questions of a practice set release learners practise in the learning's collection after position
   * `after` (null for the first page), for picking a lecture checkpoint (`ReleaseQuestionPage`).
   */
  async questions(learningId: string, { slug, version }: CatalogVersion, after: number | null): Promise<ReleaseQuestionPage> {
    const bounds = { count: pageLimits.releaseQuestions, bytes: pageLimits.releaseQuestionBytes }
    const rows = `SELECT q.id, q.position, json_extract(q.item, '$.prompt') AS prompt,
        length(CAST(json_extract(q.item, '$.prompt') AS BLOB)) AS size
      FROM catalog_questions q JOIN catalog_releases r ON r.id = q.release_id JOIN learnings g ON g.collection_id = r.collection_id
      WHERE g.id = ?3 AND (r.slug, r.version) = (?4, ?5) AND ${practisedRelease('r')} AND ${author('read')} AND q.position > ?6 ORDER BY q.position`
    const { results } = await this.db.prepare(bytePage(rows, 'position', bounds))
      .bind(...await this.args(), learningId, slug, version, after ?? -1).all<{ id: string; prompt: string; position: number; page_start: number }>()
    const { page, last } = bytePageOf(results, bounds)
    return { questions: page.map(({ id, prompt }) => ({ id, prompt })), nextCursor: last ? String(last.position) : null }
  }
}
