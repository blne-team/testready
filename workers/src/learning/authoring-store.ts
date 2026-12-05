import type {
  AuthoredLecture, AuthoredLectureMedia, AuthoredModule, CanvasItem, LearningDraft, LearningInput, LectureDraft, LectureInput, LectureRecording,
  ModuleInput,
} from '@testready/shared'
import { learningLimits } from '@testready/shared'
import { collectionStaffAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { AccountRepository } from '../platform/request'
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
/** An author who may ask the AI to plan the syllabus: staff who edit it, or its owner with the tutor granted. */
const learningPlanner = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('ai.learning_plan')}))`
/** Staff who may try a staff learning's draft guide with the tutor. */
const guidePreviewer = (g = 'g') => `(${g}.owner_id IS NULL AND ${collectionStaffAccess('content.tutor.preview', `${g}.collection_id`)})`
export const roles = { read: learningReader, edit: learningEditor, publish: learningPublisher, plan: learningPlanner, previewGuide: guidePreviewer }
export type Role = keyof typeof roles

/** Learning `g` as the author ?1, signed in with session ?2, may use it for `role`. */
export const author = (role: Role, g = 'g') => liveAccount('?1', roles[role](g), '?2')

// A learning draws only on its own collection: the collection is the pool of materials and practice sets its lectures
// cite, show and ask, which is also what its learners can read.

/** Every section `details` cites is a section of a published material revision in the collection of learning `g`. */
export const citable = (details: string, collection = 'g.collection_id') => `NOT EXISTS (
  SELECT 1 FROM json_each(${details}, '$.references') ref WHERE NOT EXISTS (
    SELECT 1 FROM study_materials m, json_each(m.publication, '$.sections') section
    WHERE m.id = json_extract(ref.value, '$.materialId') AND m.collection_id = ${collection}
      AND m.published_revision = json_extract(ref.value, '$.revision') AND json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')))`

/**
 * The checkpoint in `details`, if any, asks questions of the practice set release it names in the collection of learning
 * `g`. The lecture keeps that release, whether or not a newer one follows.
 */
const checkpoint = (details: string, collection = 'g.collection_id') => `(json_type(${details}, '$.practice') = 'null' OR EXISTS (
  SELECT 1 FROM catalog_releases r WHERE r.collection_id = ${collection}
    AND (r.slug, r.version) = (json_extract(${details}, '$.practice.slug'), json_extract(${details}, '$.practice.version'))
    AND NOT EXISTS (SELECT 1 FROM json_each(${details}, '$.practice.questionIds') choice WHERE NOT EXISTS (
      SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.id = choice.value))))`

/** Every quiz card in the canvas `items` asks a question of the practice set release it names in the collection of learning `g`. */
const quizzesAsk = (items: string, collection = 'g.collection_id') => `NOT EXISTS (
  SELECT 1 FROM json_each(${items}) item WHERE json_extract(item.value, '$.kind') = 'quiz' AND NOT EXISTS (
    SELECT 1 FROM catalog_releases r JOIN catalog_questions q ON q.release_id = r.id
    WHERE r.collection_id = ${collection} AND q.id = json_extract(item.value, '$.question.id')
      AND (r.slug, r.version) = (json_extract(item.value, '$.question.slug'), json_extract(item.value, '$.question.version'))))`

/**
 * Every slides player in the canvas `items` shows the document of a published material revision in the collection of
 * learning `g`, at a page the document has.
 */
const documentsShown = (items: string, collection = 'g.collection_id') => `NOT EXISTS (
  SELECT 1 FROM json_each(${items}) item WHERE json_extract(item.value, '$.kind') = 'slides' AND NOT EXISTS (
    SELECT 1 FROM study_materials m
    WHERE m.id = json_extract(item.value, '$.document.materialId') AND m.collection_id = ${collection}
      AND m.published_revision = json_extract(item.value, '$.document.revision')
      AND json_extract(item.value, '$.page') <= json_extract(m.publication, '$.document.pages')))`

/** Its recording, when `details` has one, has a transcript; only staff learnings (`g`) carry recordings. */
const mediaReady = (details: string) => `(json_type(${details}, '$.media') = 'null'
  OR (g.owner_id IS NULL AND json_array_length(${details}, '$.media.cues') > 0))`

/**
 * The one readiness rule of a lecture of learning `g`, with `details` (its references, checkpoint and recording) and canvas
 * `items`: everything it cites, asks and shows is in the learning's collection at the revision and release it names, and
 * on publishing its recording has a transcript. Saving a lecture in any way checks it, and so does publishing, since what
 * the lecture names may have changed since it was saved. A recording is uploaded before its transcript is written, so a
 * draft may carry one without a transcript until it is published.
 */
export const lectureReady = (details: string, items: string, { publishing = false } = {}) =>
  `${citable(details)} AND ${checkpoint(details)} AND ${quizzesAsk(items)} AND ${documentsShown(items)}${publishing ? ` AND ${mediaReady(details)}` : ''}`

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
 * learners find it until it is published again. `ready` is what publishing the item rechecks.
 */
export const publication = {
  learning: { set: 'publication = draft, published_revision = revision', ready: citable('item.draft') },
  module: { set: 'publication = draft, published_revision = revision', ready: '1' },
  lecture: {
    set: 'publication = draft, published_revision = revision, published_module_id = module_id',
    ready: lectureReady('item.draft', "json_extract(item.draft, '$.items')", { publishing: true }),
  },
  guide: { set: 'publication = instructions, published_revision = revision', ready: '1' },
} as const satisfies Record<Published, { set: string; ready: string }>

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

export const learningFields = `g.id, g.collection_id AS collectionId, g.owner_id IS NOT NULL AS owned, g.revision, g.published_revision AS publishedRevision,
  g.draft, ${removable('learning')} AS removable`
// The editor lists modules and lectures with their editable details (`details`, the draft without the canvas and
// recording), so a details edit saves without reading the item first.
export const moduleFields = `m.id, m.learning_id AS learningId, m.revision, m.published_revision AS publishedRevision,
  m.draft AS details, ${removable('module')} AS removable`
export const lectureFields = `l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision, l.published_revision AS publishedRevision,
  json_remove(l.draft, '$.items', '$.media') AS details, ${removable('lecture')} AS removable`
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
export const authoredLectureMedia = ({ media, ...row }: LectureRow & { media: string | null }): AuthoredLectureMedia =>
  ({ ...authoredLecture(row), media: media ? JSON.parse(media) as LectureRecording : null })

/** A lecture draft as its author reads it: the editor's fields with its canvas and recording. */
export type LectureContent = LectureInput & { position: number; media: LectureRecording | null; items: CanvasItem[] }

/** Who and what a change belongs to: the learning (a SQL expression over ?1, bound to `id`) that `id` of `kind` is in. */
interface ChangeOwner { kind: Published; id: string }

export abstract class AuthoringStore extends AccountRepository {
  /**
   * Runs `statement` with what follows every authoring change: an audit entry when it changed a staff learning (naming the
   * connected agent that made it, if one did), publication of an own learning's changed drafts, then `read`, which reads
   * back what changed, and `also`. `owner` names the item whose learning the change belongs to.
   */
  protected async write<T>(statement: D1PreparedStatement, owner: ChangeOwner, action: string, target: string,
    { detail = null, read, also = [] }: { detail?: string | null; read?: D1PreparedStatement; also?: D1PreparedStatement[] } = {}) {
    const learning = learningOfItem(owner.kind, '?1')
    const [changed, ...rest] = await this.db.batch([
      statement,
      auditStatement(this.db, { actor: this.actor, session: await this.session, action, target, detail },
        { sql: `changes() > 0 AND ${staffLearning(learning)}`, args: [owner.id] }),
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
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ${learning} AND g.owner_id = ?2 AND ${publication[kind].ready})`)
      .bind(id, this.actor))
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

  async lecture(id: string): Promise<LectureDraft | null> {
    const row = await this.db.prepare(`SELECT ${lectureFields}, l.draft ${ofKind.lecture.from} WHERE l.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), id).first<LectureRow & { draft: string }>()
    if (!row) return null
    const { draft, ...summary } = row
    return { ...authoredLecture(summary), ...JSON.parse(draft) as LectureContent }
  }

  /** A statement that reads item `id` of `kind` back as the editor lists it, after a change. */
  protected async readBack(kind: Kind, id: string) {
    const fields = { learning: learningFields, module: moduleFields, lecture: `${lectureFields}, json_extract(l.draft, '$.media') AS media` }[kind]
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
