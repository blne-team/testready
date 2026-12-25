import {
  newId, pageLimits, type SetRelease, type ItemPage, type LearningInput, type LearningWorkspace, type LectureChange, type LectureInput, type ManagedLearning, type MaterialFile,
  type MaterialSectionPage, type ModuleInput, type Problem, type PublishedLearning, type PublishedPart, type QuotaUse, type ReleaseQuestionPage, type SyllabusChange, type SyllabusOrder,
  type TutorGuideDraft,
} from '@testready/shared'
import { authored, lastChange, stateOf } from '../../access/sql/authored'
import { collectionOpen } from '../../access/sql/conditions'
import { me, withMe } from '../../access/repository'
import { allowed, personMay } from '../../access/sql/rule'
import { referencedSection, sectionRows } from '../../catalog/materials/citations'
import { practisable } from '../../catalog/questions/releases'
import { AuditSql } from '../../platform/audit'
import { bytePage, bytePageOf, pageOf } from '../../platform/web/http'
import { quotaOf, quotaUse } from '../../platform/storage/quotas'
import { sortCursor, sortCursorOf, type SortCursor } from '../../platform/web/request'
import {
  appended, author, authoredLecture, authoredModule, AuthoringStore, checkpoint, citable, learningDraft, learningFields, learningOfItem, ofKind, publication,
  publishedRevision, removable, roles, staffLearning, standing, syllabusLimits, syllabusRoom, tables, type Kind, type LearningRow, type LectureRow, type ModuleRow, type Published, type Role,
} from './store'

/** The `cursor` query value of a page of a collection's staff learnings (`sortCursor`), by title, then id. */
export const collectionLearningCursor = (value: string | undefined) => sortCursor(value, 2)

/** SQL: the learnings of their own the member keeps, and their quota of them. */
const ownLearnings = `(SELECT COUNT(*) FROM learnings WHERE organization_id = ?1 AND owner_id = ${me})`
const learningQuota = quotaOf(me, 'learnings')

/** A material or practice set of learning `g`'s collection its author may draw on: staff who read its content, or a member who learns from it. */
const sourceReadable = (id: string, learner: 'learning.view' | 'practice.view') => `(${allowed('content.read', id)} OR ${allowed(learner, id)})`

type GuideRow = Pick<TutorGuideDraft, 'instructions' | 'revision' | 'publishedRevision'> & { changed: string | null }
const guideFields = `guide.instructions, guide.revision, ${publishedRevision('guide', 'guide')} AS publishedRevision, NULL AS changed`
const guideDraft = (row: GuideRow): TutorGuideDraft => ({ ...row, ...standing(row) })

/**
 * Authoring of learnings, their syllabus of modules and lectures, and tutor guides, and publishing. Staff author learnings
 * for the people who learn from their collection: each change is audited, and learners see it once published. A member with
 * `learning.create` authors learnings of their own, which are private to them and published as they are saved. What lessons
 * themselves are is saved by `AuthoringSources`.
 */
export class LearningAuthoring extends AuthoringStore {
  /** A page of the staff learnings of a collection, by title. */
  async collectionLearnings(collectionId: string, cursor: SortCursor | null): Promise<ItemPage<ManagedLearning>> {
    const title = "json_extract(g.draft, '$.title') COLLATE NOCASE"
    const count = (more: string) => `(SELECT COUNT(*) FROM learning_lectures l WHERE l.organization_id = ?1 AND l.learning_id = g.id${more})`
    const { results } = await this.prepare(`SELECT g.id, json_extract(g.draft, '$.title') AS title, g.revision, ${publishedRevision('learning', 'g')} AS publishedRevision,
        ${lastChange('g.id')} AS changed, ${count('')} AS lectures, ${count(' AND l.published_revision IS NOT NULL')} AS publishedLectures
      FROM learnings g WHERE g.organization_id = ?1 AND g.collection_id = ?3 AND g.owner_id IS NULL AND ${author('read')} AND ${cursor ? `(${title}, g.id) > (?4, ?5)` : '1'}
      ORDER BY ${title}, g.id LIMIT ${pageLimits.collectionLearnings + 1}`, collectionId, ...cursor ?? [])
      .all<Omit<ManagedLearning, 'state' | 'changed' | 'can'> & { changed: string | null }>()
    const { page, last } = pageOf(results, pageLimits.collectionLearnings)
    return { items: await authored(this.scope, page, stateOf), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  /**
   * Creates a learning in a collection. A staff learning (`owned` false) needs content editing rights on the collection;
   * an own learning needs `learning.create` there, the collection open, and fewer own learnings than the member's quota.
   * The author says which: staff who also make learnings of their own choose in the place they start from. Returns the
   * learning, also when a replay finds it already made.
   */
  async createLearning(id: string, collectionId: string, input: LearningInput, owned: boolean) {
    const may = owned ? `${allowed('personal.manage', me)} AND ${personMay('learning.create', '?4')} AND ${collectionOpen('?4')} AND ${ownLearnings} < ${learningQuota}` : allowed('content.write', '?4')
    const { reads: [read] } = await this.write([
      this.prepare(`${withMe} INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'learning', ${owned ? me : 'g.collection_id'} FROM (SELECT id AS collection_id FROM collections
        WHERE organization_id = ?1 AND id = ?4) g WHERE ${may} AND ${citable('?5')} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, collectionId, JSON.stringify(input)),
      this.prepare(`${withMe} INSERT INTO learnings (organization_id, id, collection_id, owner_id, draft) SELECT ?1, ?3, ?4, ${owned ? me : 'NULL'}, ?5 WHERE changes() = 1 RETURNING id`, id, collectionId, JSON.stringify(input)),
    ], { kind: 'learning', id }, 'learning.created', id, { reads: [this.readBack('learning', id)] })
    const row = read![0] as LearningRow | undefined
    return row && row.collectionId === collectionId ? learningDraft(row) : null
  }

  /** The member's learnings of their own and their quota, when they may make no more; null otherwise. */
  async atOwnLimit(): Promise<QuotaUse | null> {
    const row = await this.prepare(`${withMe} SELECT ${ownLearnings} AS used, ${learningQuota} AS quota WHERE NOT ${ownLearnings} < ${learningQuota}`).first<{ used: number; quota: number }>()
    return row && quotaUse(row)
  }

  async saveLearning(id: string, input: LearningInput, revision: number) {
    const { changed, reads: [read] } = await this.write([this.prepare(`UPDATE learnings AS g SET draft = ?4, revision = revision + 1
      WHERE g.organization_id = ?1 AND g.id = ?3 AND g.revision = ?5 AND ${author('edit')} AND ${citable('?4', 'g.draft')} RETURNING id`, id, JSON.stringify(input), revision)],
    { kind: 'learning', id }, 'learning.updated', id, { reads: [this.readBack('learning', id)] })
    return changed ? learningDraft(read![0] as LearningRow) : null
  }

  async workspace(id: string): Promise<LearningWorkspace | null> {
    const readable = `g.organization_id = ?1 AND g.id = ?3 AND ${author('read')}`
    const can = (Object.keys(roles) as Role[]).filter(role => role !== 'read').map(role => `'${role}', json(CASE WHEN ${author(role)} THEN 'true' ELSE 'false' END)`)
    const [learning, modules, lectures, guide, materials, cited, practiceSets] = await this.db.batch([
      this.prepare(`SELECT ${learningFields}, json_object(${can.join(', ')}) AS can FROM learnings g WHERE ${readable}`, id),
      this.syllabusOf('module', '?3', id), this.syllabusOf('lecture', '?3', id), this.guideStatement(id),
      this.prepare(`SELECT m.id, m.published_revision AS revision, json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
          json_extract(m.publication, '$.file') AS file
        FROM learnings g JOIN materials m ON m.organization_id = ?1 AND m.collection_id = g.collection_id
        WHERE ${readable} AND m.published_revision IS NOT NULL AND ${sourceReadable('m.id', 'learning.view')} ORDER BY title COLLATE NOCASE, m.id`, id),
      this.prepare(`WITH refs AS (
          SELECT ref.value FROM learnings g JOIN json_each(g.draft, '$.references') ref WHERE ${readable}
          UNION SELECT ref.value FROM learnings g JOIN learning_lectures l ON l.organization_id = ?1 AND l.learning_id = g.id
            JOIN json_each(l.draft, '$.references') ref WHERE ${readable})
        SELECT m.id AS materialId, m.published_revision AS revision, section.id AS sectionId, section.locator
        FROM refs ref JOIN learnings g ON ${readable} JOIN materials m ON m.organization_id = ?1 AND m.collection_id = g.collection_id JOIN ${sectionRows} ON ${referencedSection('ref')}`, id),
      this.prepare(`SELECT d.id AS setId, d.title, (SELECT MAX(version) FROM catalog_releases WHERE organization_id = ?1 AND practice_set_id = d.id) AS version
        FROM learnings g JOIN practice_sets d ON d.organization_id = ?1 AND d.collection_id = g.collection_id
        WHERE ${readable} AND ${practisable('d.id')} AND ${sourceReadable('d.id', 'practice.view')} ORDER BY d.title COLLATE NOCASE, d.id`, id),
    ])
    const row = learning!.results[0] as (LearningRow & { can: string }) | undefined
    if (!row) return null
    const { can: permitted, ...draft } = row
    return {
      learning: learningDraft(draft), modules: (modules!.results as ModuleRow[]).map(authoredModule), lectures: (lectures!.results as LectureRow[]).map(authoredLecture),
      guide: guide!.results[0] ? guideDraft(guide!.results[0] as GuideRow) : null,
      materials: (materials!.results as (Omit<LearningWorkspace['materials'][number], 'file'> & { file: string | null })[])
        .map(material => ({ ...material, file: material.file ? JSON.parse(material.file) as MaterialFile : null })),
      cited: cited!.results as LearningWorkspace['cited'], practiceSets: practiceSets!.results as LearningWorkspace['practiceSets'], can: JSON.parse(permitted) as LearningWorkspace['can'],
    }
  }

  /** The parts of a learning learners may see, as its editor lists them. */
  async parts(id: string): Promise<PublishedLearning | null> {
    const [learning, modules, lectures, guide] = await this.db.batch([this.readBack('learning', id), this.syllabusOf('module', '?3', id), this.syllabusOf('lecture', '?3', id), this.guideStatement(id)])
    const row = learning!.results[0] as LearningRow | undefined
    return row ? {
      learning: learningDraft(row), modules: (modules!.results as ModuleRow[]).map(authoredModule), lectures: (lectures!.results as LectureRow[]).map(authoredLecture),
      guide: guide!.results[0] ? guideDraft(guide!.results[0] as GuideRow) : null,
    } : null
  }

  /**
   * Publishes `items`, parts of staff learning `learningId`, together or not at all: each at the revision the author read,
   * a lecture only with a lesson and once it claims every clip of `narration` (the clips its lesson needs, by lecture).
   * Parts published already stay as they are. Whether it did.
   */
  async publish(learningId: string, items: readonly PublishedPart[], narration: readonly { lecture: string; clip: string }[]) {
    const token = newId()
    const listed = (kind: Published) => `json_each(?5) want WHERE json_extract(want.value, '$.kind') = '${kind}'`
    const [value, revision] = ["json_extract(want.value, '$.id')", "json_extract(want.value, '$.revision')"]
    const key = (kind: Published) => kind === 'guide' ? 'learning_id' : 'id'
    const inLearning = { learning: 'item.id = ?3', module: 'item.learning_id = ?3', lecture: 'item.learning_id = ?3', guide: 'item.learning_id = ?3' } as const
    const kinds = ['learning', 'module', 'lecture', 'guide'] as const
    const ready = kinds.map(kind => `NOT EXISTS (SELECT 1 FROM ${listed(kind)} AND NOT EXISTS (SELECT 1 FROM ${tables[kind]} item
      WHERE item.organization_id = ?1 AND item.${key(kind)} = ${value} AND ${inLearning[kind]} AND item.revision = ${revision} AND ${publication[kind].ready}))`)
    const claimed = 'EXISTS (SELECT 1 FROM learnings WHERE organization_id = ?1 AND id = ?3 AND write_token = ?4)'
    const args = [learningId, token, JSON.stringify(items)] as const
    const results = await this.db.batch([
      this.prepare(`UPDATE learnings AS g SET write_token = ?4 WHERE g.organization_id = ?1 AND g.id = ?3 AND ${author('publish')} AND ${ready.join(' AND ')}
        AND NOT EXISTS (SELECT 1 FROM json_each(?6) wanted WHERE NOT EXISTS (SELECT 1 FROM lecture_narration n
          WHERE (n.organization_id, n.lecture_id, n.clip) = (?1, json_extract(wanted.value, '$.lecture'), json_extract(wanted.value, '$.clip')))) RETURNING id`, ...args, JSON.stringify(narration)),
      ...kinds.flatMap(kind => {
        const waiting = `item.organization_id = ?1 AND ${inLearning[kind]} AND item.published_revision IS NOT item.revision
          AND item.${key(kind)} IN (SELECT ${value} FROM ${listed(kind)}) AND ${claimed}`
        return [
          // Recorded before the update, over the parts it is about to publish.
          this.audit({ action: `${kind}.published`, target: new AuditSql<string>(`item.${key(kind)}`), detail: new AuditSql("json_object('revision', item.revision)") } as never,
            { from: `${tables[kind]} item`, sql: waiting, args }),
          this.prepare(`UPDATE ${tables[kind]} AS item SET ${publication[kind].set} WHERE ${waiting}`, ...args),
        ]
      }),
    ])
    return results[0]!.results.length > 0
  }

  /**
   * Why `items` were not published: the parts that moved on since the author read them, by the revision they are at now, or
   * else the problems to fix, where `missing` counts the clips of narration each lecture lacks.
   */
  async unpublished(learningId: string, items: readonly PublishedPart[], missing: ReadonlyMap<string, number>): Promise<{ moved: PublishedPart[]; problems: Problem[] }> {
    const parts = await this.parts(learningId)
    if (!parts) return { moved: [], problems: [] }
    const now = (part: PublishedPart) => part.kind === 'learning' ? parts.learning : part.kind === 'guide' ? parts.guide
      : (part.kind === 'module' ? parts.modules : parts.lectures).find(item => item.id === part.id)
    const moved = items.flatMap(part => {
      const item = now(part)
      return item?.revision === part.revision ? [] : [{ ...part, revision: item?.revision ?? -1 }]
    })
    const problems = items.flatMap(({ kind, id }): Problem[] => {
      const lecture = kind === 'lecture' ? parts.lectures.find(entry => entry.id === id) : undefined
      if (!lecture) return []
      const item = { kind: 'lecture', id, title: lecture.title } as const
      return [...lecture.pages ? [] : [{ code: 'no_lesson' as const, item }], ...missing.get(id) ? [{ code: 'narration_missing' as const, item, count: missing.get(id)! }] : []]
    })
    return { moved, problems }
  }

  /** Withdraws a part of a staff learning from its learners; one they do not see already stays so. Every part as it is now, or null when it is out of reach. */
  async withdraw(kind: Published, id: string) {
    const learningId = await this.learningOf(kind, id)
    if (!learningId) return null
    await this.write([this.prepare(`UPDATE ${tables[kind]} AS item SET publication = NULL, published_revision = NULL${kind === 'lecture' ? ', published_module_id = NULL' : ''}
      WHERE item.organization_id = ?1 AND item.${kind === 'guide' ? 'learning_id' : 'id'} = ?3 AND item.published_revision IS NOT NULL
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.organization_id = ?1 AND g.id = ?4 AND ${author('publish')}) RETURNING revision`, id, learningId)],
    { kind, id }, `${kind}.withdrawn`, id, { detail: new AuditSql(`(SELECT json_object('revision', revision) FROM ${tables[kind]} WHERE organization_id = ?1 AND ${kind === 'guide' ? 'learning_id' : 'id'} = ?3)`) as never })
    return this.parts(learningId)
  }

  /** The learning item `id` of `kind` belongs to, when the author may read it. */
  async learningOf(kind: Published, id: string) {
    return this.prepare(`SELECT g.id FROM learnings g WHERE g.organization_id = ?1 AND g.id = ${learningOfItem(kind, '?3')} AND ${author('read')}`, id).first<string>('id')
  }

  /**
   * Deletes a learning, module or lecture with what it holds (a learning's boards and own materials go with it, and the
   * tutor output kept on them), when `removable` allows it. Learners' chats about a deleted lecture stay in the learning
   * without an anchor.
   */
  async remove(kind: Kind, id: string) {
    const { from, alias } = ofKind[kind]
    const target = `EXISTS (SELECT 1 ${from} WHERE ${alias}.organization_id = ?1 AND ${alias}.id = ?3 AND ${removable(kind)})`
    const results = await this.db.batch([
      // An own lecture drafted in another module but still published in this one is withdrawn, so it stays.
      ...kind === 'module' ? [this.prepare(`UPDATE learning_lectures SET publication = NULL, published_revision = NULL, published_module_id = NULL
        WHERE organization_id = ?1 AND published_module_id = ?3 AND module_id <> ?3 AND ${target}`, id)] : [],
      // Recorded first, on the same condition as the deletion, since a deleted learning no longer says it was staff's.
      this.audit({ action: `${kind}.deleted`, target: id } as never, { sql: `${target} AND ${staffLearning(learningOfItem(kind, '?3'))}`, args: [id] }),
      this.prepare(`WITH held AS (SELECT resource_id AS id FROM resource_scopes WHERE organization_id = ?1 AND scope_id = ?3),
        lectured AS (SELECT id FROM held UNION SELECT id FROM learning_lectures WHERE organization_id = ?1 AND module_id IN (SELECT id FROM held)),
        gone AS (SELECT id FROM lectured
          UNION SELECT id FROM boards WHERE organization_id = ?1 AND (learning_id IN (SELECT id FROM lectured) OR lecture_id IN (SELECT id FROM lectured))
          UNION SELECT id FROM materials WHERE organization_id = ?1 AND learning_id IN (SELECT id FROM lectured))
        DELETE FROM resources WHERE organization_id = ?1 AND id IN (SELECT id FROM gone) AND ${target} RETURNING id`, id),
    ])
    return results.at(-1)!.results.length > 0
  }

  /**
   * Creates a module, last in the syllabus and within its size limit, or saves one's details at `revision`. Returns the
   * module as the editor lists it, also when a replayed create finds it already made, or null when nothing changed.
   */
  async saveModule(id: string, learningId: string, input: ModuleInput, revision: number | null) {
    const draft = JSON.stringify(input)
    const learning = `learnings g WHERE g.organization_id = ?1 AND g.id = ?4 AND ${author('edit')}`
    const { changed, reads: [read] } = await this.write(revision === null ? [
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'module', g.id FROM ${learning} AND ${syllabusRoom('1', '0', '?5', '?6')}
        AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, learningId, ...syllabusLimits),
      this.prepare(`INSERT INTO learning_modules (organization_id, id, learning_id, draft) SELECT ?1, ?3, ?4, ${appended('?5', { learning: '?4' })} WHERE changes() = 1 RETURNING id`, id, learningId, draft),
    ] : [this.prepare(`UPDATE learning_modules AS m SET draft = json_set(?5, '$.position', json_extract(m.draft, '$.position')), revision = revision + 1
      WHERE m.organization_id = ?1 AND m.id = ?3 AND m.learning_id = ?4 AND m.revision = ?6 AND EXISTS (SELECT 1 FROM ${learning}) RETURNING id`, id, learningId, draft, revision)],
    { kind: 'learning', id: learningId }, revision === null ? 'module.created' : 'module.updated', id, { reads: [this.readBack('module', id)] })
    const row = read![0] as ModuleRow | undefined
    return row && (changed || revision === null) && row.learningId === learningId ? authoredModule(row) : null
  }

  /**
   * Creates a lecture, last in a module of the learning, with no lesson, or saves its details at `revision`, keeping its
   * place and lesson; only `orderSyllabus` moves a lecture. Returns the lecture as the editor lists it with its learning's
   * modules, also when a replayed create finds it already made, or null when nothing changed.
   */
  async saveLecture(id: string, learningId: string, input: LectureInput, place: { moduleId: string } | { revision: number }) {
    const details = JSON.stringify(input)
    const created = 'moduleId' in place
    const edited = `json_set(?5, '$.position', json_extract(l.draft, '$.position'), '$.lesson', json(json_extract(l.draft, '$.lesson')))`
    const learning = `learnings g WHERE g.organization_id = ?1 AND g.id = ?4 AND ${author('edit')}`
    const { changed, reads: [read, modules] } = await this.write(created ? [
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'lecture', g.id FROM ${learning}
        AND EXISTS (SELECT 1 FROM learning_modules m WHERE m.organization_id = ?1 AND m.id = ?6 AND m.learning_id = g.id) AND ${citable('?5')} AND ${checkpoint('?5')}
        AND ${syllabusRoom('0', '1', '?7', '?8')} AND NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = ?1 AND id = ?3)`, id, learningId, details, place.moduleId, ...syllabusLimits),
      this.prepare(`INSERT INTO learning_lectures (organization_id, id, learning_id, module_id, draft)
        SELECT ?1, ?3, ?4, ?6, json_set(${appended('?5', { module: '?6' })}, '$.lesson', NULL) WHERE changes() = 1 RETURNING id`, id, learningId, details, place.moduleId),
    ] : [this.prepare(`UPDATE learning_lectures AS l SET revision = revision + 1, draft = ${edited}
      WHERE l.organization_id = ?1 AND l.id = ?3 AND l.learning_id = ?4 AND l.revision = ?6
        AND EXISTS (SELECT 1 FROM ${learning} AND ${citable('?5', 'l.draft')} AND ${checkpoint('?5', 'l.draft')}) RETURNING id`, id, learningId, details, place.revision)],
    { kind: 'learning', id: learningId }, created ? 'lecture.created' : 'lecture.updated', id, { reads: [this.readBack('lecture', id), this.syllabusOf('module', '?3', learningId)] })
    const row = read![0] as LectureRow | undefined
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
    const modules = JSON.stringify(order.modules.map((module, index) => ({ id: module.id, revision: module.revision, position: index + 1 })))
    const lectures = JSON.stringify(order.modules.flatMap(module => module.lectures.map((lecture, index) =>
      ({ id: lecture.id, revision: lecture.revision, moduleId: module.id, position: index + 1 }))))
    const listed = (table: string, wanted: string) => `(SELECT COUNT(*) FROM ${table} WHERE organization_id = ?1 AND learning_id = g.id) = json_array_length(${wanted})
      AND NOT EXISTS (SELECT 1 FROM json_each(${wanted}) want WHERE NOT EXISTS (SELECT 1 FROM ${table} item
        WHERE item.organization_id = ?1 AND item.learning_id = g.id AND item.id = json_extract(want.value, '$.id') AND item.revision = json_extract(want.value, '$.revision')))`
    const claimed = 'EXISTS (SELECT 1 FROM learnings WHERE organization_id = ?1 AND id = ?3 AND write_token = ?4)'
    /** The listed place `want` of item `alias`, from the list ?5. */
    const wanted = (alias: string) => `FROM json_each(?5) want WHERE ${alias}.organization_id = ?1 AND ${alias}.learning_id = ?3 AND json_extract(want.value, '$.id') = ${alias}.id`
    const moved = (alias: string) => `json_extract(${alias}.draft, '$.position') IS NOT json_extract(want.value, '$.position')`
    const results = await this.db.batch([
      this.prepare(`UPDATE learnings AS g SET write_token = ?4 WHERE g.organization_id = ?1 AND g.id = ?3 AND ${author('edit')}
        AND ${listed('learning_modules', '?5')} AND ${listed('learning_lectures', '?6')} RETURNING id`, learningId, token, modules, lectures),
      this.prepare(`UPDATE learning_modules AS m SET revision = revision + 1, draft = json_set(m.draft, '$.position', json_extract(want.value, '$.position'))
        ${wanted('m')} AND ${moved('m')} AND ${claimed}`, learningId, token, modules),
      this.prepare(`UPDATE learning_lectures AS l SET revision = revision + 1, module_id = json_extract(want.value, '$.moduleId'),
          draft = json_set(l.draft, '$.position', json_extract(want.value, '$.position'))
        ${wanted('l')} AND (l.module_id IS NOT json_extract(want.value, '$.moduleId') OR ${moved('l')}) AND ${claimed}`, learningId, token, lectures),
      this.audit({ action: 'learning.syllabus_ordered', target: learningId }, { sql: `${claimed} AND ${staffLearning('?3')}`, args: [learningId, token] }),
      ...this.publishOwn('?3', learningId),
      this.syllabusOf('module', '?3', learningId), this.syllabusOf('lecture', '?3', learningId),
    ])
    if (!results[0]!.results.length) return null
    return { modules: (results.at(-2)!.results as ModuleRow[]).map(authoredModule), lectures: (results.at(-1)!.results as LectureRow[]).map(authoredLecture) }
  }

  private guideStatement(learningId: string) {
    return this.prepare(`SELECT ${guideFields} FROM learning_guides guide JOIN learnings g ON g.organization_id = ?1 AND g.id = guide.learning_id
      WHERE guide.organization_id = ?1 AND g.id = ?3 AND ${author('read')}`, learningId)
  }

  async guide(learningId: string): Promise<TutorGuideDraft | null> {
    const row = await this.guideStatement(learningId).first<GuideRow>()
    return row && guideDraft(row)
  }

  /** Creates the learning's tutor guide, or saves it at `revision`; returns the guide, or null when nothing changed. */
  async saveGuide(learningId: string, instructions: string, revision: number | null) {
    const editable = `learnings g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${author('edit')}`
    const { changed } = await this.write([revision === null
      ? this.prepare(`INSERT INTO learning_guides (organization_id, learning_id, instructions) SELECT ?1, g.id, ?4 FROM ${editable} ON CONFLICT DO NOTHING RETURNING learning_id`, learningId, instructions)
      : this.prepare(`UPDATE learning_guides SET instructions = ?4, revision = revision + 1 WHERE organization_id = ?1 AND learning_id = ?3 AND revision = ?5
          AND EXISTS (SELECT 1 FROM ${editable}) RETURNING learning_id`, learningId, instructions, revision)],
    { kind: 'learning', id: learningId }, revision === null ? 'guide.created' : 'guide.updated', learningId)
    return changed ? this.guide(learningId) : null
  }

  /**
   * A page of the sections of published material `materialId` of the learning's collection at its published revision
   * `revision`, after position `after` (null for the first page), for citing one; null when the author cannot read the
   * learning or the material, or the material is not published at that revision.
   */
  async materialSections(learningId: string, materialId: string, revision: number, after: number | null): Promise<MaterialSectionPage | null> {
    const material = 'learnings g JOIN materials m ON m.organization_id = ?1 AND m.collection_id = g.collection_id'
    const published = `g.organization_id = ?1 AND g.id = ?3 AND ${author('read')} AND m.id = ?4 AND m.published_revision = ?5 AND ${sourceReadable('m.id', 'learning.view')}`
    const size = pageLimits.materialSections
    const [found, rows] = await this.db.batch([
      this.prepare(`SELECT 1 FROM ${material} WHERE ${published}`, learningId, materialId, revision),
      this.prepare(`SELECT section.id, section.locator, section.page, section.start, section.position FROM ${material}
          JOIN ${sectionRows} ON section.organization_id = ?1 AND section.material_id = m.id AND section.revision = m.published_revision
        WHERE ${published} AND section.position > ?6 ORDER BY section.position LIMIT ${size + 1}`, learningId, materialId, revision, after ?? -1),
    ])
    if (!found!.results.length) return null
    type SectionRow = { id: string; locator: string; page: number | null; start: number | null; position: number }
    const { page, last } = pageOf(rows!.results as SectionRow[], size)
    return {
      items: page.map(({ page: pdfPage, start, position: _position, ...section }) => ({ ...section, ...(pdfPage !== null && { page: pdfPage }), ...(start !== null && { start }) })),
      nextCursor: last ? String(last.position) : null,
    }
  }

  /**
   * A page of the questions of a practice set release learners practise in the learning's collection after position
   * `after` (null for the first page), for picking a lecture checkpoint (`ReleaseQuestionPage`).
   */
  async questions(learningId: string, { setId, version }: SetRelease, after: number | null): Promise<ReleaseQuestionPage> {
    const bounds = { count: pageLimits.releaseQuestions, bytes: pageLimits.releaseQuestionBytes }
    const rows = `SELECT q.id, q.position, json_extract(q.item, '$.prompt') AS prompt, length(CAST(json_extract(q.item, '$.prompt') AS BLOB)) AS size
      FROM learnings g JOIN practice_sets d ON d.organization_id = ?1 AND d.collection_id = g.collection_id AND d.id = ?4
        JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND r.version = ?5 AND r.exam_only = 0
        JOIN catalog_questions q ON q.organization_id = ?1 AND q.practice_set_id = d.id AND q.version = r.version
      WHERE g.organization_id = ?1 AND g.id = ?3 AND ${author('read')} AND ${sourceReadable('d.id', 'practice.view')} AND q.position > ?6 ORDER BY q.position`
    const { results } = await this.prepare(bytePage(rows, 'position', bounds), learningId, setId, version, after ?? -1).all<{ id: string; prompt: string; position: number; page_start: number }>()
    const { page, last } = bytePageOf(results, bounds)
    return { items: page.map(({ id, prompt }) => ({ id, prompt })), nextCursor: last ? String(last.position) : null }
  }
}
