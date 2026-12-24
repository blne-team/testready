import {
  learningLimits, type AuthoredLecture, type AuthoredModule, type DraftLessonPages, type LastChange, type LearningDraft, type LearningInput, type LectureDraftRead, type LectureInput,
  type LessonHeader, type ModuleInput, type OrganizationAuditDetails, type Permission,
} from '@testready/shared'
import { lastChange, stateOf } from '../access/authored'
import { collectionOpen } from '../access/conditions'
import { ScopedRepository } from '../access/repository'
import { allowed, personMay } from '../access/rule'
import { siteMedia } from '../ai/capabilities'
import { referencedSection, sectionRows } from '../catalog/citations'
import type { RequestContext } from '../platform/http'
import { lessonPagesOf, lessonPagesPage, onLessonPage, type LessonPageRow } from '../platform/lesson-pages'
import { narrationColumn, narrationOf, type NarrationVoice } from './narration-clips'

/**
 * What every authoring repository shares: who may do what with a learning, what a save checks, how items are read back as
 * the editor lists them, and the write that follows every change (its audit entry and the publication of an own learning's
 * drafts).
 */

/** Staff who hold `permission` on staff learning `g`. */
const staff = (g: string, permission: Permission) => `(${g}.owner_id IS NULL AND ${allowed(permission, `${g}.id`)})`
/** The member whose own learning `g` is, who holds `permission` in their space while they may still make learnings of its collection, which is open. */
const owner = (g: string, permission: 'personal.view' | 'personal.manage') => `(${g}.owner_id IS NOT NULL AND ${allowed(permission, `${g}.id`)}
  AND ${collectionOpen(`${g}.collection_id`)} AND ${personMay('learning.create', `${g}.collection_id`)})`
/** Who may do what with learning `g`: staff, or the member who made it. An own learning is published as it is saved, and narrated by a member who may use voices. */
export const roles = {
  read: (g: string) => `(${staff(g, 'content.read')} OR ${owner(g, 'personal.view')})`,
  edit: (g: string) => `(${staff(g, 'content.write')} OR ${owner(g, 'personal.manage')})`,
  publish: (g: string) => staff(g, 'content.publish'),
  narrate: (g: string) => `(${staff(g, 'content.write')} OR (${owner(g, 'personal.manage')} AND ${allowed('speech.use', '?1')}))`,
  previewGuide: (g: string) => staff(g, 'content.tutor.preview'),
}
export type Role = keyof typeof roles

/** Learning `g` as the session may use it for `role`. */
export const author = (role: Role, g = 'g') => roles[role](g)

// A learning draws only on its own collection: the collection is the pool of materials and practice sets its lectures
// cite and ask, which is also what its learners can read.

/**
 * Every reference `refs` lists (a SQL query of rows whose `value` is a reference) is a section of a published material of
 * learning `g`'s collection, or one `kept` lists: what the draft named already. A material republished since makes a
 * reference stale, which readers are told of; it does not stop the author's next save.
 */
const allCitable = (refs: string, kept: string) => `NOT EXISTS (SELECT 1 FROM (${refs}) ref WHERE NOT EXISTS (SELECT 1 FROM materials m, ${sectionRows}
    WHERE m.organization_id = ?1 AND ${referencedSection('ref')} AND m.collection_id = g.collection_id)
  AND NOT EXISTS (SELECT 1 FROM (${kept}) known WHERE json(known.value) = json(ref.value)))`
/** The references of details `details` (a learning's or a lecture's). */
const detailRefs = (details: string) => `SELECT value FROM json_each(${details}, '$.references')`

/** Every section `details` cites, new to a learning or lecture whose draft details are `before` (NULL for a new one), is one of its collection's. */
export const citable = (details: string, before = 'NULL') => allCitable(detailRefs(details), detailRefs(before))

/** The position before a lesson's first page, from which a read starts at its beginning. */
export const beforeFirstPage = -1

/**
 * A lecture's lesson pages as a candidate snapshot checks them: a SQL query of rows whose `page` is a page's JSON. By
 * default, the pages of the draft of lecture `lectureId`.
 */
const draftPages = (lectureId: string) => `SELECT page.page FROM lecture_pages page WHERE ${onLessonPage('page', lectureId, 'draft')}`

/** The objects of the pages `pages` lists (see `draftPages`), as `FROM` rows `object`. */
const objectsIn = (pages: string) => `(${pages}) candidate, json_each(candidate.page, '$.objects') object`

/** The references of the objects of the pages `pages` lists. */
const pageRefs = (pages: string) => `SELECT cite.value FROM ${objectsIn(pages)}, json_each(object.value, '$.cites') cite`
/** Every section the pages `pages` cite is one of learning `g`'s collection, or one lecture `lectureId`'s draft pages cite already. */
export const lessonCitable = (pages: string, lectureId: string) => allCitable(pageRefs(pages), pageRefs(draftPages(lectureId)))

/**
 * The checkpoint in `details`, if any, is the one of the draft details `before`, or asks questions of the practice set
 * release it names in the collection of learning `g`, a release learners practise and not one kept for exams. The lecture
 * keeps that release, whether or not a newer one follows.
 */
export const checkpoint = (details: string, before = 'NULL') => `(json_type(${details}, '$.practice') = 'null' OR json_extract(${details}, '$.practice') IS json_extract(${before}, '$.practice')
  OR EXISTS (SELECT 1 FROM catalog_releases r JOIN practice_sets d ON d.organization_id = ?1 AND d.id = r.practice_set_id
    WHERE r.organization_id = ?1 AND d.collection_id = g.collection_id AND r.exam_only = 0
      AND (r.practice_set_id, r.version) = (json_extract(${details}, '$.practice.setId'), json_extract(${details}, '$.practice.version'))
      AND NOT EXISTS (SELECT 1 FROM json_each(${details}, '$.practice.questionIds') choice WHERE NOT EXISTS (
        SELECT 1 FROM catalog_questions q WHERE (q.organization_id, q.practice_set_id, q.version, q.id) = (?1, r.practice_set_id, r.version, choice.value)))))`

/**
 * SQL: the lesson object `object` (a `json_each` row) shows the lecture file `m` (a `lecture_media` row): it names the
 * file by its `media`, and is of the kind the file is for.
 */
export const showsMedia = (object: string, m: string) =>
  `json_extract(${object}.value, '$.media') = ${m}.id AND json_extract(${object}.value, '$.kind') = ${m}.kind`

/** SQL: the lesson object `object` names a file (`media`) that lecture `lectureId` does not hold for an object of its kind. */
export const unheldMedia = (object: string, lectureId: string) => `json_extract(${object}.value, '$.media') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM lecture_media m WHERE m.organization_id = ?1 AND m.lecture_id = ${lectureId} AND ${showsMedia(object, 'm')})`

/** Every file the pages `pages` lists show is lecture `lectureId`'s, for objects of their kind (SQL expressions). */
export const lessonMediaHeld = (pages: string, lectureId: string) => `NOT EXISTS (SELECT 1 FROM ${objectsIn(pages)} WHERE ${unheldMedia('object', lectureId)})`

export type Kind = 'learning' | 'module' | 'lecture'
export type Published = Kind | 'guide'
export const tables = { learning: 'learnings', module: 'learning_modules', lecture: 'learning_lectures', guide: 'learning_guides' } as const
/** The learning column of each kind's table, so one statement can find the learning an item belongs to. */
const learningColumn = { learning: 'id', module: 'learning_id', lecture: 'learning_id', guide: 'learning_id' } as const
export const ofKind = {
  learning: { from: 'FROM learnings g', alias: 'g' },
  module: { from: 'FROM learning_modules m JOIN learnings g ON g.organization_id = m.organization_id AND g.id = m.learning_id', alias: 'm' },
  lecture: { from: 'FROM learning_lectures l JOIN learnings g ON g.organization_id = l.organization_id AND g.id = l.learning_id', alias: 'l' },
} as const

/** The learning item `id` (a SQL expression) of `kind` belongs to, as a SQL expression; a guide is named by its learning. */
export const learningOfItem = (kind: Published, id: string) => kind === 'learning' || kind === 'guide' ? id
  : `(SELECT learning_id FROM ${tables[kind]} WHERE organization_id = ?1 AND id = ${id})`

/**
 * Publishing `item`: its draft becomes what learners see, and a lecture is published in the module its draft sits in, where
 * learners find it until it is published again; the schema's `lecture_pages_published` copies its draft pages as it does.
 * Only a lecture has something it needs first (`ready`): a lesson with a page.
 */
export const publication = {
  learning: { set: 'publication = draft, published_revision = revision', ready: '1' },
  module: { set: 'publication = draft, published_revision = revision', ready: '1' },
  lecture: {
    set: 'publication = draft, published_revision = revision, published_module_id = module_id',
    ready: `json_type(item.draft, '$.lesson') = 'object' AND EXISTS (${draftPages('item.id')})`,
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
    WHERE inside.organization_id = ?1 AND (inside.module_id = m.id OR inside.published_module_id = m.id) AND inside.published_revision IS NOT NULL)))`,
  lecture: `(g.owner_id IS NOT NULL OR l.published_revision IS NULL)`,
} as const satisfies Record<Kind, string>
/** A member deletes their own at any time, also once its collection closes to them. */
export const removable = (kind: Kind) => `((${staff('g', 'content.write')} OR (g.owner_id IS NOT NULL AND ${allowed('personal.manage', 'g.id')})) AND ${deletable[kind]})`

/** Whether learning `id` (a SQL expression) is a staff learning, whose changes are audited. */
export const staffLearning = (id: string) => `EXISTS (SELECT 1 FROM learnings WHERE organization_id = ?1 AND id = ${id} AND owner_id IS NULL)`

/** The syllabus size limits, bound after a statement's own parameters for `syllabusRoom`. */
export const syllabusLimits = [learningLimits.modules, learningLimits.lectures] as const
/** Learning `g` has room for `modules` more modules and `lectures` more lectures within the limits bound at `moduleLimit` and `lectureLimit`. */
export function syllabusRoom(modules: string, lectures: string, moduleLimit: string, lectureLimit: string) {
  return `(SELECT COUNT(*) FROM learning_modules WHERE organization_id = ?1 AND learning_id = g.id) + ${modules} <= ${moduleLimit}
    AND (SELECT COUNT(*) FROM learning_lectures WHERE organization_id = ?1 AND learning_id = g.id) + ${lectures} <= ${lectureLimit}`
}

/**
 * `draft` (a SQL expression of a module's or lecture's details) placed last: after the modules of learning `learning`, or
 * the lectures of module `module`. A new module or lecture is appended; only the syllabus order moves it.
 */
export const appended = (draft: string, siblings: { learning: string } | { module: string }) => `json_set(${draft}, '$.position',
  (SELECT COALESCE(MAX(json_extract(sibling.draft, '$.position')), 0) + 1 FROM ${'learning' in siblings
    ? `learning_modules sibling WHERE sibling.organization_id = ?1 AND sibling.learning_id = ${siblings.learning}`
    : `learning_lectures sibling WHERE sibling.organization_id = ?1 AND sibling.module_id = ${siblings.module}`}))`

export const learningFields = `g.id, g.collection_id AS collectionId, g.owner_id IS NOT NULL AS owned, g.revision, ${publishedRevision('learning', 'g')} AS publishedRevision,
  g.draft, ${removable('learning')} AS removable, ${lastChange('g.id')} AS changed`
// The editor lists modules and lectures with their editable details (`details`, the draft without the lesson), so a
// details edit saves without reading the item first.
export const moduleFields = `m.id, m.learning_id AS learningId, m.revision, ${publishedRevision('module', 'm')} AS publishedRevision,
  m.draft AS details, ${removable('module')} AS removable, ${lastChange('m.id')} AS changed`
export const lectureFields = `l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision, ${publishedRevision('lecture', 'l')} AS publishedRevision,
  json_remove(l.draft, '$.lesson') AS details, ${removable('lecture')} AS removable, ${lastChange('l.id')} AS changed,
  (SELECT COUNT(*) FROM lecture_pages page WHERE ${onLessonPage('page', 'l.id', 'draft')}) AS pages`
/** The syllabus order the editor lists modules and lectures in. */
export const moduleOrder = `json_extract(m.draft, '$.position'), json_extract(m.draft, '$.title') COLLATE NOCASE, m.id`
export const lectureOrder = `json_extract(l.draft, '$.position'), json_extract(l.draft, '$.title') COLLATE NOCASE, l.id`

type Standing = 'state' | 'changed'
/** Where a row stands and who changed it last, from its revisions and `lastChange`. */
export const standing = ({ revision, publishedRevision, changed }: { revision: number; publishedRevision: number | null; changed: string | null }) =>
  ({ state: stateOf({ revision, publishedRevision }), changed: changed ? JSON.parse(changed) as LastChange : null })
export type LearningRow = Omit<LearningDraft, keyof LearningInput | 'owned' | 'removable' | Standing> & { owned: number; draft: string; removable: number; changed: string | null }
export const learningDraft = ({ draft, owned, removable, ...row }: LearningRow): LearningDraft =>
  ({ ...row, ...standing(row), owned: owned === 1, removable: removable === 1, ...JSON.parse(draft) as LearningInput })
export type ModuleRow = Omit<AuthoredModule, 'removable' | keyof ModuleInput | 'position' | Standing> & { removable: number; details: string; changed: string | null }
export type LectureRow = Omit<AuthoredLecture, 'removable' | keyof LectureInput | 'position' | Standing> & { removable: number; details: string; changed: string | null }
/** A module or lecture row as the editor lists it: its details spread out and `removable` as a boolean. */
const listed = <Row extends ModuleRow | LectureRow>({ details, ...row }: Row) => ({ ...row, ...standing(row), ...JSON.parse(details) as object, removable: row.removable === 1 })
export const authoredModule = (row: ModuleRow) => listed(row) as unknown as AuthoredModule
export const authoredLecture = (row: LectureRow) => listed(row) as unknown as AuthoredLecture

/** What a draft lesson's pages are read with: the lecture's revision, its lesson's header (JSON) and the clips it claims. */
type DraftLessonRow = { revision: number; lesson: string | null; clips: string }
/** A lecture draft row as `lecture` reads it: the editor's fields with what its lesson's pages are read with. */
type LectureDraftRow = LectureRow & DraftLessonRow

export abstract class AuthoringStore extends ScopedRepository {
  /** The organization's speech provider, which a lecture draft's narration is read with. */
  private readonly speech: () => Promise<NarrationVoice | undefined>

  constructor(c: RequestContext) {
    super(c.get('scope'))
    this.speech = async () => (await siteMedia(c)).speech
  }

  /**
   * Runs `statements`, of which the last makes the change and returns a row when it did, with what follows every authoring
   * change: an audit entry when it changed a staff learning, `then` (the statements that complete the change, such as a
   * lesson's page rows), publication of an own learning's changed drafts, then `reads`, whose rows it answers. The change
   * belongs to the learning that item `id` of `kind` is in.
   */
  protected async write<A extends keyof OrganizationAuditDetails>(statements: D1PreparedStatement[], { kind, id }: { kind: Published; id: string }, action: A, target: string,
    { detail = null, then = [], reads = [] }: { detail?: OrganizationAuditDetails[A] | null; then?: D1PreparedStatement[]; reads?: D1PreparedStatement[] } = {}) {
    const learning = learningOfItem(kind, '?3')
    const results = await this.db.batch([
      ...statements,
      this.audit({ action, target, detail } as never, { sql: `changes() > 0 AND ${staffLearning(learning)}`, args: [id] }),
      ...then,
      ...this.publishOwn(learning, id),
      ...reads,
    ])
    return { changed: results[statements.length - 1]!.results.length > 0, reads: results.slice(results.length - reads.length).map(result => result.results) }
  }

  /**
   * Publishes every changed, ready draft of the member's own learning `learning` (a SQL expression over ?3, bound to `id`),
   * so the learning they study is the one they edit.
   */
  protected publishOwn(learning: string, id: string) {
    return (['learning', 'module', 'lecture', 'guide'] as const).map(kind => this.prepare(`UPDATE ${tables[kind]} AS item
      SET ${publication[kind].set} WHERE item.organization_id = ?1 AND item.${learningColumn[kind]} = ${learning} AND item.published_revision IS NOT item.revision
        AND NOT ${draftIsPublished(kind, 'item')} AND ${publication[kind].ready}
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.organization_id = ?1 AND g.id = ${learning} AND ${owner('g', 'personal.manage')})`, id))
  }

  /** Whether the author may read item `id` of `kind` (a guide named by its learning), and whether they may edit it. */
  async reach(kind: Published, id: string): Promise<'edit' | 'read' | null> {
    const { from, alias } = kind === 'guide' ? { from: 'FROM learnings g', alias: 'g' } : ofKind[kind]
    const row = await this.prepare(`SELECT ${author('edit')} AS edits ${from} WHERE ${alias}.organization_id = ?1 AND ${alias}.id = ?3 AND ${author('read')}`, id).first<{ edits: number }>()
    return row && (row.edits ? 'edit' : 'read')
  }

  /** The learning's draft as the editor shows it, when the author may read it. */
  async learning(id: string) {
    const row = await this.readBack('learning', id).first<LearningRow>()
    return row && learningDraft(row)
  }

  async module(id: string) {
    const row = await this.readBack('module', id).first<ModuleRow>()
    return row && authoredModule(row)
  }

  /** The lecture draft as the syllabus lists it. */
  async lectureSummary(id: string) {
    const row = await this.readBack('lecture', id).first<LectureRow>()
    return row && authoredLecture(row)
  }

  /** The lecture draft with its lesson's header and first page of pages, when the author may read it. */
  async lecture(id: string): Promise<LectureDraftRead | null> {
    const pages = await this.draftPages<LectureDraftRow>(lectureFields, id, beforeFirstPage)
    if (!pages) return null
    const { row: { lesson: header, clips: _clips, ...summary }, lesson } = pages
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
    const where = `l.organization_id = ?1 AND l.id = ?3 AND ${author('read')}`
    const [found, pages] = await this.db.batch([
      this.prepare(`SELECT ${fields}, json_extract(l.draft, '$.lesson') AS lesson, ${narrationColumn('l.id')} ${ofKind.lecture.from} WHERE ${where}`, id),
      this.prepare(lessonPagesPage(ofKind.lecture.from, where, 'draft', '?4'), id, after),
    ])
    const row = found!.results[0] as Row | undefined
    if (!row) return null
    const { lesson, nextCursor } = lessonPagesOf(row.lesson, pages!.results as LessonPageRow[])
    const narration = await narrationOf(this.scope, await this.speech(), lesson, row.clips)
    return { row, lesson: { revision: row.revision, pages: lesson?.pages ?? [], narration, nextCursor } satisfies DraftLessonPages }
  }

  /** A statement that reads item `id` of `kind` back as the editor lists it, after a change. */
  protected readBack(kind: Kind, id: string) {
    const fields = { learning: learningFields, module: moduleFields, lecture: lectureFields }[kind]
    const { from, alias } = ofKind[kind]
    return this.prepare(`SELECT ${fields} ${from} WHERE ${alias}.organization_id = ?1 AND ${alias}.id = ?3 AND ${author('read')}`, id)
  }

  /** A statement that reads every module, or lecture, of learning `learning` (a SQL expression over ?3, bound to `id`) as the editor lists them. */
  protected syllabusOf(kind: 'module' | 'lecture', learning: string, id: string) {
    const [fields, order] = kind === 'module' ? [moduleFields, moduleOrder] : [lectureFields, lectureOrder]
    return this.prepare(`SELECT ${fields} ${ofKind[kind].from} WHERE g.organization_id = ?1 AND g.id = ${learning} AND ${author('read')} ORDER BY ${order}`, id)
  }

  /** Whether `modules` more modules and `lectures` more lectures would exceed the learning's syllabus limits. */
  async exceedsSyllabus(learningId: string, modules: number, lectures: number) {
    return !!await this.prepare(`SELECT 1 FROM learnings g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${author('read')} AND NOT ${syllabusRoom('?4', '?5', '?6', '?7')}`,
      learningId, modules, lectures, ...syllabusLimits).first()
  }
}
