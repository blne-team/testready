import type {
  AuthoredLecture, AuthoredModule, DraftLessonPages, LearningDraft, LearningInput, LectureDraftRead, LectureInput, LessonHeader, ModuleInput,
} from '@testready/shared'
import { learningLimits, type AuditAction, type AuditDetails } from '@testready/shared'
import { collectionStaffAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { siteMedia } from '../ai/capabilities'
import { referencedSection, sectionRows } from '../catalog/materials'
import { practisedRelease } from '../catalog/repository'
import { auditStatement } from '../platform/audit'
import type { RequestContext } from '../platform/http'
import { AccountRepository } from '../platform/request'
import { lessonPagesOf, lessonPagesPage, onLessonPage, type LessonPageRow } from '../platform/lesson-pages'
import { narrationColumn, narrationOf, type NarrationVoice } from './narration-clips'
import { learningEditor, ownerAuthor } from './repository'

/**
 * What every authoring repository shares: who may do what with a learning, the readiness rules a save and a publication
 * check, how items are read back as the editor lists them, and the write that follows every change (its audit entry and
 * the publication of an own learning's drafts).
 */

/** An account that reads a learning's drafts: staff who can read its collection's content, or its owner. */
const learningReader = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.read', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')}))`
/** Staff who publish a staff learning; an own learning is published as it is saved. */
const learningPublisher = (g = 'g') => `(${g}.owner_id IS NULL AND ${collectionStaffAccess('content.publish', `${g}.collection_id`)})`
/** An author who may have the lesson's narration synthesized: staff who edit it, or its owner with read-aloud granted. */
const learningNarrator = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')} AND ${learningAccess('ai.speech')}))`
/** Staff who may try a staff learning's draft guide with the tutor. */
const guidePreviewer = (g = 'g') => `(${g}.owner_id IS NULL AND ${collectionStaffAccess('content.tutor.preview', `${g}.collection_id`)})`
export const roles = {
  read: learningReader, edit: learningEditor, publish: learningPublisher, narrate: learningNarrator, previewGuide: guidePreviewer,
}
export type Role = keyof typeof roles

/** Learning `g` as the author ?1, signed in with session ?2, may use it for `role`. */
export const author = (role: Role, g = 'g') => liveAccount('?1', roles[role](g), '?2')

// A learning draws only on its own collection: the collection is the pool of materials and practice sets its lectures
// cite and ask, which is also what its learners can read.

/**
 * Every reference `refs` lists (a SQL query of rows whose `value` is a reference) is a section of a published material
 * revision in `collection`.
 */
const allCitable = (refs: string, collection: string) => `NOT EXISTS (SELECT 1 FROM (${refs}) ref
  WHERE NOT EXISTS (SELECT 1 FROM materials m, ${sectionRows}
    WHERE ${referencedSection('ref')} AND m.collection_id = ${collection}))`

/** Every section `details` (a learning's or a lecture's details) cites is a section of its learning `g`'s collection. */
export const citable = (details: string, collection = 'g.collection_id') =>
  allCitable(`SELECT value FROM json_each(${details}, '$.references')`, collection)

/** The position before a lesson's first page, from which a read starts at its beginning. */
export const beforeFirstPage = -1

/**
 * A lecture's lesson pages as a candidate snapshot checks them: a SQL query of rows whose `page` is a page's JSON. By
 * default, the pages of the draft of lecture `lectureId`.
 */
const draftPages = (lectureId: string) => `SELECT page.page FROM lecture_pages page WHERE ${onLessonPage('page', lectureId, 'draft')}`

/** The objects of the pages `pages` lists (see `draftPages`), as `FROM` rows `object`. */
const objectsIn = (pages: string) => `(${pages}) candidate, json_each(candidate.page, '$.objects') object`

/** Every section the objects of the pages `pages` lists cite is a section of learning `g`'s collection. */
const lessonCitable = (pages: string) =>
  allCitable(`SELECT cite.value FROM ${objectsIn(pages)}, json_each(object.value, '$.cites') cite`, 'g.collection_id')

/**
 * The checkpoint in `details`, if any, asks questions of the practice set release it names in the collection of learning
 * `g`, a release learners practise (`practisedRelease`). The lecture keeps that release, whether or not a newer one follows.
 */
const checkpoint = (details: string, collection = 'g.collection_id') => `(json_type(${details}, '$.practice') = 'null' OR EXISTS (
  SELECT 1 FROM catalog_releases r WHERE r.collection_id = ${collection} AND ${practisedRelease('r')}
    AND (r.slug, r.version) = (json_extract(${details}, '$.practice.slug'), json_extract(${details}, '$.practice.version'))
    AND NOT EXISTS (SELECT 1 FROM json_each(${details}, '$.practice.questionIds') choice WHERE NOT EXISTS (
      SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.id = choice.value))))`

/**
 * SQL: the lesson object `object` (a `json_each` row) shows the lecture file `m` (a `lecture_media` row): it names the
 * file by its `media`, and is of the kind the file is for.
 */
export const showsMedia = (object: string, m: string) =>
  `json_extract(${object}.value, '$.media') = ${m}.id AND json_extract(${object}.value, '$.kind') = ${m}.kind`

/** SQL: the lesson object `object` names a file (`media`) that lecture `lectureId` does not hold for an object of its kind. */
export const unheldMedia = (object: string, lectureId: string) => `json_extract(${object}.value, '$.media') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM lecture_media m WHERE m.lecture_id = ${lectureId} AND ${showsMedia(object, 'm')})`

/** Every file the pages `pages` lists show is lecture `lectureId`'s, for objects of their kind (SQL expressions). */
const lessonMediaHeld = (pages: string, lectureId: string) => `NOT EXISTS (SELECT 1 FROM ${objectsIn(pages)} WHERE ${unheldMedia('object', lectureId)})`

/**
 * The lecture readiness rule for a complete candidate snapshot of learning `g`: its details `details` and its lesson's
 * pages `pages` (by default its draft's). Saves recheck the collection's sources and the lesson's files; a page's own
 * structure is validated by `lessonPage` before it can be stored. Publishing also requires a lesson with a page.
 */
export const lectureReady = (details: string, lectureId: string, { publishing = false, pages = draftPages(lectureId) } = {}) =>
  `${citable(details)} AND ${lessonCitable(pages)} AND ${checkpoint(details)} AND ${lessonMediaHeld(pages, lectureId)}${publishing
    ? ` AND json_type(${details}, '$.lesson') = 'object' AND EXISTS (${pages})` : ''}`

export type Kind = 'learning' | 'module' | 'lecture'
export type Published = Kind | 'guide'
export const tables = { learning: 'learnings', module: 'learning_modules', lecture: 'learning_lectures', guide: 'learning_guides' } as const
/** The learning column of each kind's table, so one statement can find the learning an item belongs to. */
const learningColumn = { learning: 'id', module: 'learning_id', lecture: 'learning_id', guide: 'learning_id' } as const
export const ofKind = {
  learning: { from: 'FROM learnings g', alias: 'g' },
  module: { from: 'FROM learning_modules m JOIN learnings g ON g.id = m.learning_id', alias: 'm' },
  lecture: { from: 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id', alias: 'l' },
} as const

/** The learning item `id` (a SQL expression) of `kind` belongs to, as a SQL expression; a guide is named by its learning. */
export const learningOfItem = (kind: Published, id: string) => kind === 'learning' || kind === 'guide' ? id
  : `(SELECT learning_id FROM ${tables[kind]} WHERE id = ${id})`

/**
 * Publishing `item`: its draft becomes what learners see, and a lecture is published in the module its draft sits in, where
 * learners find it until it is published again; the schema's `lecture_pages_published` copies its draft pages as it does.
 * `ready` is what publishing the item rechecks.
 */
export const publication = {
  learning: { set: 'publication = draft, published_revision = revision', ready: citable('item.draft') },
  module: { set: 'publication = draft, published_revision = revision', ready: '1' },
  lecture: {
    set: 'publication = draft, published_revision = revision, published_module_id = module_id',
    ready: lectureReady('item.draft', 'item.id', { publishing: true }),
  },
  guide: { set: 'publication = instructions, published_revision = revision', ready: '1' },
} as const satisfies Record<Published, { set: string; ready: string }>

/** JSON documents `a` and `b` are the same; a publication is a verbatim copy of its draft, written the same way. */
const sameJson = (a: string, b: string) => `${a} = ${b}`

/**
 * Lecture `x`'s draft pages are its publication's: the same pages at the same places, each copied verbatim when it was
 * published (`lecture_pages_published` in the schema).
 */
const samePages = (x: string) => `(SELECT COUNT(*) FROM lecture_pages page WHERE ${onLessonPage('page', `${x}.id`, 'draft')})
    = (SELECT COUNT(*) FROM lecture_pages page WHERE ${onLessonPage('page', `${x}.id`, 'publication')})
  AND NOT EXISTS (SELECT 1 FROM lecture_pages page WHERE ${onLessonPage('page', `${x}.id`, 'draft')} AND NOT EXISTS (
    SELECT 1 FROM lecture_pages published WHERE ${onLessonPage('published', `${x}.id`, 'publication')}
      AND (published.id, published.position, published.page) = (page.id, page.position, page.page)))`

/** The draft of item `x` of `kind` is what publishing it would make its publication (see `publication`). */
const draftMatches = {
  learning: (x: string) => sameJson(`${x}.draft`, `${x}.publication`),
  module: (x: string) => sameJson(`${x}.draft`, `${x}.publication`),
  lecture: (x: string) => `${x}.module_id IS ${x}.published_module_id AND ${sameJson(`${x}.draft`, `${x}.publication`)} AND ${samePages(x)}`,
  guide: (x: string) => `${x}.instructions = ${x}.publication`,
} as const satisfies Record<Published, (x: string) => string>

/**
 * Item `x` of `kind` is published and its draft, though saved since, is again exactly what learners see, as when an author
 * reverts an edit. Such a draft is not published again: a new publication would restart learners' progress on it and end
 * their chats about it for no change.
 */
const draftIsPublished = (kind: Published, x: string) =>
  `(${x}.published_revision IS NOT NULL AND ${x}.published_revision IS NOT ${x}.revision AND ${draftMatches[kind](x)})`

/**
 * The revision of item `x` of `kind` that learners see, as authors read it: its draft's own revision when the draft is again
 * what learners see, so it reads as published rather than as changed.
 */
export const publishedRevision = (kind: Published, x: string) =>
  `CASE WHEN ${draftIsPublished(kind, x)} THEN ${x}.revision ELSE ${x}.published_revision END`

/**
 * Whether the author may delete the item now: an own learning's items at any time; a staff learning while it is not
 * published; a staff module or lecture while neither it nor any lecture in it (where its draft sits or where it was
 * published) is published, so nothing learners see goes with it.
 */
const deletable = {
  learning: `(g.owner_id IS NOT NULL OR g.published_revision IS NULL)`,
  module: `(g.owner_id IS NOT NULL OR (m.published_revision IS NULL AND NOT EXISTS (SELECT 1 FROM learning_lectures inside
    WHERE (inside.module_id = m.id OR inside.published_module_id = m.id) AND inside.published_revision IS NOT NULL)))`,
  lecture: `(g.owner_id IS NOT NULL OR l.published_revision IS NULL)`,
} as const satisfies Record<Kind, string>
export const removable = (kind: Kind) => `(${author('edit')} AND ${deletable[kind]})`

/** Whether learning `id` (a SQL expression) is a staff learning, whose changes are audited. */
export const staffLearning = (id: string) => `EXISTS (SELECT 1 FROM learnings WHERE id = ${id} AND owner_id IS NULL)`

/** The syllabus size limits, bound after a statement's own parameters for `syllabusRoom`. */
export const syllabusLimits = [learningLimits.modules, learningLimits.lectures] as const
/** Learning `g` has room for `modules` more modules and `lectures` more lectures within the limits bound at `moduleLimit` and `lectureLimit`. */
export function syllabusRoom(modules: string, lectures: string, moduleLimit: string, lectureLimit: string) {
  return `(SELECT COUNT(*) FROM learning_modules WHERE learning_id = g.id) + ${modules} <= ${moduleLimit}
    AND (SELECT COUNT(*) FROM learning_lectures WHERE learning_id = g.id) + ${lectures} <= ${lectureLimit}`
}

/**
 * `draft` (a SQL expression of a module's or lecture's details) placed last: after the modules of learning `learning`, or
 * the lectures of module `module`. A new module or lecture is appended; only the syllabus order moves it.
 */
export const appended = (draft: string, siblings: { learning: string } | { module: string }) => `json_set(${draft}, '$.position',
  (SELECT COALESCE(MAX(json_extract(sibling.draft, '$.position')), 0) + 1 FROM ${'learning' in siblings
    ? `learning_modules sibling WHERE sibling.learning_id = ${siblings.learning}`
    : `learning_lectures sibling WHERE sibling.module_id = ${siblings.module}`}))`

export const learningFields = `g.id, g.collection_id AS collectionId, g.owner_id IS NOT NULL AS owned, g.revision, ${publishedRevision('learning', 'g')} AS publishedRevision,
  g.draft, ${removable('learning')} AS removable`
// The editor lists modules and lectures with their editable details (`details`, the draft without the lesson), so a
// details edit saves without reading the item first.
export const moduleFields = `m.id, m.learning_id AS learningId, m.revision, ${publishedRevision('module', 'm')} AS publishedRevision,
  m.draft AS details, ${removable('module')} AS removable`
export const lectureFields = `l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision, ${publishedRevision('lecture', 'l')} AS publishedRevision,
  json_remove(l.draft, '$.lesson') AS details, ${removable('lecture')} AS removable`
/** The syllabus order the editor lists modules and lectures in. */
export const moduleOrder = `json_extract(m.draft, '$.position'), json_extract(m.draft, '$.title') COLLATE NOCASE, m.id`
export const lectureOrder = `json_extract(l.draft, '$.position'), json_extract(l.draft, '$.title') COLLATE NOCASE, l.id`

export type LearningRow = Omit<LearningDraft, keyof LearningInput | 'owned' | 'removable'> & { owned: number; draft: string; removable: number }
export const learningDraft = ({ draft, owned, removable, ...row }: LearningRow): LearningDraft =>
  ({ ...row, owned: owned === 1, removable: removable === 1, ...JSON.parse(draft) as LearningInput })
/** A module or lecture row as the editor lists it: its details spread out and `removable` as a boolean. */
const flagged = <T extends object>({ details, ...row }: T & { removable: number; details: string }) =>
  ({ ...row, ...JSON.parse(details) as object, removable: row.removable === 1 }) as Omit<T, 'removable' | 'details'> & { removable: boolean }
export type ModuleRow = Omit<AuthoredModule, 'removable' | keyof ModuleInput | 'position'> & { removable: number; details: string }
export type LectureRow = Omit<AuthoredLecture, 'removable' | keyof LectureInput | 'position'> & { removable: number; details: string }
export const authoredModule = (row: ModuleRow) => flagged(row) as AuthoredModule
export const authoredLecture = (row: LectureRow) => flagged(row) as AuthoredLecture

/** What a draft lesson's pages are read with: the lecture's revision, its lesson's header (JSON) and the clips it claims. */
type DraftLessonRow = { revision: number; lesson: string | null; clips: string }
/** A lecture draft row as `lecture` reads it: the editor's fields with what its lesson's pages are read with. */
type LectureDraftRow = LectureRow & DraftLessonRow

/** Who and what a change belongs to: the learning (a SQL expression over ?1, bound to `id`) that `id` of `kind` is in. */
interface ChangeOwner { kind: Published; id: string }

export abstract class AuthoringStore extends AccountRepository {
  /** The site's speech provider, which a lecture draft's narration is read with. */
  private readonly speech: () => Promise<NarrationVoice | undefined>

  constructor(c: RequestContext) {
    super(c)
    this.speech = async () => (await siteMedia(c)).speech
  }

  /**
   * Runs `statement` with what follows every authoring change: an audit entry when it changed a staff learning (naming the
   * connected agent that made it, if one did), `then` (the statements that complete the change, such as a lesson's page
   * rows), publication of an own learning's changed drafts, then `read`, which reads back what changed, and `also`.
   * `owner` names the item whose learning the change belongs to.
   */
  protected async write<T>(statement: D1PreparedStatement, owner: ChangeOwner, action: AuditAction, target: string,
    { detail = null, then = [], read, also = [] }: {
      detail?: AuditDetails[AuditAction]; then?: D1PreparedStatement[]; read?: D1PreparedStatement; also?: D1PreparedStatement[]
    } = {}) {
    const learning = learningOfItem(owner.kind, '?1')
    const [changed, ...rest] = await this.db.batch([
      statement,
      auditStatement(this.db, { actor: this.actor, session: await this.session, action, target, detail },
        { sql: `changes() > 0 AND ${staffLearning(learning)}`, args: [owner.id] }),
      ...then,
      ...this.publishOwn(learning, owner.id),
      ...read ? [read] : [],
      ...also,
    ])
    const reads = rest.slice(rest.length - also.length - (read ? 1 : 0))
    return { changed: changed!.meta.changes > 0, row: read ? reads[0]!.results[0] as T | undefined : undefined, also: reads.slice(read ? 1 : 0).map(result => result.results) }
  }

  /**
   * Publishes every changed, ready draft of the actor's own learning `learning` (a SQL expression over ?1, bound to `id`),
   * so the learning they study is the one they edit.
   */
  protected publishOwn(learning: string, id: string) {
    return (['learning', 'module', 'lecture', 'guide'] as const).map(kind => this.db.prepare(`UPDATE ${tables[kind]} AS item
      SET ${publication[kind].set} WHERE item.${learningColumn[kind]} = ${learning} AND item.published_revision IS NOT item.revision
        AND NOT ${draftIsPublished(kind, 'item')} AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ${learning} AND g.owner_id = ?2 AND ${publication[kind].ready})`)
      .bind(id, this.actor))
  }

  /**
   * Where item `id` of `kind` stands, when the author may read it (a guide named by its learning, which may have none
   * yet): its revision, the revision learners see, and whether the author may publish it.
   */
  async state(kind: Published, id: string) {
    const { from, alias } = kind === 'guide'
      ? { from: 'FROM learnings g LEFT JOIN learning_guides guide ON guide.learning_id = g.id', alias: 'g' } : ofKind[kind]
    const item = kind === 'guide' ? 'guide' : alias
    const row = await this.db.prepare(`SELECT ${item}.revision, ${publishedRevision(kind, item)} AS publishedRevision,
        ${author('publish')} AS canPublish ${from} WHERE ${alias}.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), id).first<{ revision: number | null; publishedRevision: number | null; canPublish: number }>()
    return row && { ...row, canPublish: row.canPublish === 1 }
  }

  /** The learning an item belongs to, when the author may read it. */
  async learningOf(kind: Kind, id: string) {
    const row = await this.db.prepare(`SELECT g.id ${ofKind[kind].from} WHERE ${ofKind[kind].alias}.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), id).first<{ id: string }>()
    return row?.id ?? null
  }

  /** The learning's draft as the editor shows it, when the author may read it. */
  async learning(id: string) {
    const row = await this.readBack('learning', id).then(statement => statement.first<LearningRow>())
    return row ? learningDraft(row) : null
  }

  async module(id: string) {
    const row = await this.readBack('module', id).then(statement => statement.first<ModuleRow>())
    return row ? authoredModule(row) : null
  }

  /** The lecture draft with its lesson's header and first page of pages, when the author may read it. */
  async lecture(id: string): Promise<LectureDraftRead | null> {
    const pages = await this.draftPages<LectureDraftRow>(lectureFields, id, beforeFirstPage)
    if (!pages) return null
    const { row: { lesson: header, clips, ...summary }, lesson } = pages
    return { lecture: { ...authoredLecture(summary), lesson: header === null ? null : JSON.parse(header) as LessonHeader }, lesson }
  }

  /** The page of the draft lesson's pages after page position `after`, at the draft revision now, when the author may read the lecture. */
  async lessonPages(id: string, after: number): Promise<DraftLessonPages | null> {
    return (await this.draftPages<DraftLessonRow>('l.revision', id, after))?.lesson ?? null
  }

  /**
   * Lecture `id`'s `fields` (with its `revision`), its lesson's header and the clips it claims, and the page of its draft
   * lesson's pages after page position `after` with their narration, in one batch.
   */
  private async draftPages<Row extends DraftLessonRow>(fields: string, id: string, after: number) {
    const args = [...await this.args(), id] as const
    const where = `l.id = ?3 AND ${author('read')}`
    const [found, pages] = await this.db.batch([
      this.db.prepare(`SELECT ${fields}, json_extract(l.draft, '$.lesson') AS lesson, ${narrationColumn('l.id')}
        ${ofKind.lecture.from} WHERE ${where}`).bind(...args),
      this.db.prepare(lessonPagesPage(ofKind.lecture.from, where, 'draft', '?4')).bind(...args, after),
    ])
    const row = found!.results[0] as Row | undefined
    if (!row) return null
    const { lesson, nextCursor } = lessonPagesOf(row.lesson, pages!.results as LessonPageRow[])
    const narration = await narrationOf(this.db, await this.speech(), lesson, row.clips)
    return { row, lesson: { revision: row.revision, pages: lesson?.pages ?? [], narration, nextCursor } satisfies DraftLessonPages }
  }

  /** A statement that reads item `id` of `kind` back as the editor lists it, after a change. */
  protected async readBack(kind: Kind, id: string) {
    const fields = { learning: learningFields, module: moduleFields, lecture: lectureFields }[kind]
    return this.db.prepare(`SELECT ${fields} ${ofKind[kind].from} WHERE ${ofKind[kind].alias}.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), id)
  }

  /** A statement that reads every module of learning `learning` (a SQL expression over ?3, bound to `id`) as the editor lists them. */
  protected async learningModules(learning: string, id: string) {
    return this.db.prepare(`SELECT ${moduleFields} ${ofKind.module.from} WHERE g.id = ${learning} AND ${author('read')} ORDER BY ${moduleOrder}`)
      .bind(...await this.args(), id)
  }

  /** Whether `modules` more modules and `lectures` more lectures would exceed the learning's syllabus limits. */
  async exceedsSyllabus(learningId: string, modules: number, lectures: number) {
    return !!await this.db.prepare(`SELECT 1 FROM learnings g WHERE g.id = ?3 AND ${author('read')} AND NOT ${syllabusRoom('?4', '?5', '?6', '?7')}`)
      .bind(...await this.args(), learningId, modules, lectures, ...syllabusLimits).first()
  }
}
