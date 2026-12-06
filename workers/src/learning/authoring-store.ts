import type {
  AuthoredLecture, AuthoredLectureMedia, AuthoredModule, CanvasItem, LearningDraft, LearningInput, LectureDeck, LectureDraft, LectureInput, LectureRecording,
  ModuleInput,
} from '@testready/shared'
import { deckLimits, learningLimits, type AuditAction, type AuditDetails } from '@testready/shared'
import { collectionStaffAccess, learningAccess, liveAccount } from '../platform/access-sql'
import type { AiMedia } from '../ai/capabilities'
import { auditStatement } from '../platform/audit'
import type { RequestContext } from '../platform/http'
import { AccountRepository } from '../platform/request'
import { narrationColumns, narrationOf, type NarrationColumns } from './narration-clips'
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
/** An author who may have the deck's narration synthesized: staff who edit it, or its owner with read-aloud granted. */
const learningNarrator = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')} AND ${learningAccess('ai.speech')}))`
/** Staff who may try a staff learning's draft guide with the tutor. */
const guidePreviewer = (g = 'g') => `(${g}.owner_id IS NULL AND ${collectionStaffAccess('content.tutor.preview', `${g}.collection_id`)})`
export const roles = {
  read: learningReader, edit: learningEditor, publish: learningPublisher, plan: learningPlanner, narrate: learningNarrator, previewGuide: guidePreviewer,
}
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

/** The slides in a lecture snapshot. Deck structure is validated by lectureDeck before a deck can be stored. */
const deckSlides = (details: string) => `json_each(${details}, '$.deck.slides')`

/**
 * Question `q` of practice set release `r` is one the checkpoint in `details` asks. A question keeps its id across its set's
 * releases, so it is the same question in any release of the checkpoint's set.
 */
export const checkpointAsks = (details: string, r = 'r', q = 'q') => `(${r}.slug IS json_extract(${details}, '$.practice.slug')
  AND ${q}.id IN (SELECT value FROM json_each(${details}, '$.practice.questionIds')))`

/** The slide's question belongs to the learning's collection and is not one the lecture's checkpoint asks. */
const quizReady = (details: string) => `EXISTS (
  SELECT 1 FROM catalog_releases r JOIN catalog_questions q ON q.release_id = r.id
  WHERE r.collection_id = g.collection_id AND q.id = json_extract(slide.value, '$.question.id')
    AND (r.slug, r.version) = (json_extract(slide.value, '$.question.slug'), json_extract(slide.value, '$.question.version'))
    AND NOT ${checkpointAsks(details)})`

/**
 * `page` of the document of revision `revision` of material `material` (SQL expressions) can be shown: the revision is
 * published in the collection of learning `g`, and its document has that page.
 */
const documentPage = (material: string, revision: string, page: string) => `EXISTS (
  SELECT 1 FROM study_materials m WHERE m.id = ${material} AND m.collection_id = g.collection_id AND m.published_revision = ${revision}
    AND json_extract(m.publication, '$.document.id') IS NOT NULL AND ${page} <= json_extract(m.publication, '$.document.pages'))`

/** Every slide uses only the lecture's own sources and media, and its collection's published content. */
const deckReady = (details: string, lectureId: string) => `NOT EXISTS (
  SELECT 1 FROM ${deckSlides(details)} slide WHERE
    (json_extract(slide.value, '$.layout') = 'quiz' AND NOT ${quizReady(details)})
    OR NOT CASE json_extract(slide.value, '$.visual.kind')
      WHEN 'page' THEN ${documentPage("json_extract(slide.value, '$.visual.materialId')", "json_extract(slide.value, '$.visual.revision')",
        "json_extract(slide.value, '$.visual.page')")}
      WHEN 'clip' THEN COALESCE(json_extract(slide.value, '$.visual.startMs') < json_extract(${details}, '$.media.durationMs'), 0)
      WHEN 'image' THEN EXISTS (SELECT 1 FROM lecture_images i
        WHERE i.lecture_id = ${lectureId} AND i.id = json_extract(slide.value, '$.visual.media'))
      ELSE 1 END
    OR EXISTS (SELECT 1 FROM json_each(slide.value, '$.sources') source WHERE NOT EXISTS (
      SELECT 1 FROM json_each(${details}, '$.references') ref
      WHERE (json_extract(ref.value, '$.materialId'), json_extract(ref.value, '$.revision'), json_extract(ref.value, '$.sectionId'))
        = (json_extract(source.value, '$.materialId'), json_extract(source.value, '$.revision'), json_extract(source.value, '$.sectionId')))))`

/**
 * Every slides player in the canvas `items` shows the document of a published material revision in the collection of
 * learning `g`, at a page the document has.
 */
const documentsShown = (items: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${items}) item WHERE json_extract(item.value, '$.kind') = 'slides' AND NOT ${documentPage(
    "json_extract(item.value, '$.document.materialId')", "json_extract(item.value, '$.document.revision')", "json_extract(item.value, '$.page')")})`

/** Its recording, when `details` has one, has a transcript; only staff learnings (`g`) carry recordings. */
const mediaReady = (details: string) => `(json_type(${details}, '$.media') = 'null'
  OR (g.owner_id IS NULL AND json_array_length(${details}, '$.media.cues') > 0))`

/**
 * The lecture readiness rule for a complete candidate snapshot of learning `g`. Saves recheck the collection's sources
 * and the lecture's media. Publishing also requires a deck and a transcript for any recording.
 */
export const lectureReady = (details: string, lectureId: string, { publishing = false } = {}) =>
  `${citable(details)} AND ${checkpoint(details)} AND ${documentsShown(`json_extract(${details}, '$.items')`)}
    AND ${deckReady(details, lectureId)}${publishing ? ` AND ${mediaReady(details)}
      AND json_array_length(${details}, '$.deck.slides') BETWEEN ${deckLimits.minSlides} AND ${deckLimits.slides}` : ''}`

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
    ready: lectureReady('item.draft', 'item.id', { publishing: true }),
  },
  guide: { set: 'publication = instructions, published_revision = revision', ready: '1' },
} as const satisfies Record<Published, { set: string; ready: string }>

/** JSON documents `a` and `b` are the same; a publication is a verbatim copy of its draft, written the same way. */
const sameJson = (a: string, b: string) => `${a} = ${b}`

/** The draft of item `x` of `kind` is what publishing it would make its publication (see `publication`). */
const draftMatches = {
  learning: (x: string) => sameJson(`${x}.draft`, `${x}.publication`),
  module: (x: string) => sameJson(`${x}.draft`, `${x}.publication`),
  lecture: (x: string) => `${x}.module_id IS ${x}.published_module_id AND ${sameJson(`${x}.draft`, `${x}.publication`)}`,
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
// The editor lists modules and lectures with their editable details (`details`, the draft without the canvas and
// recording), so a details edit saves without reading the item first.
export const moduleFields = `m.id, m.learning_id AS learningId, m.revision, ${publishedRevision('module', 'm')} AS publishedRevision,
  m.draft AS details, ${removable('module')} AS removable`
export const lectureFields = `l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision, ${publishedRevision('lecture', 'l')} AS publishedRevision,
  json_remove(l.draft, '$.items', '$.media', '$.deck') AS details, ${removable('lecture')} AS removable`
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
export type LectureContent = LectureInput & { position: number; media: LectureRecording | null; items: CanvasItem[]; deck: LectureDeck | null }

export type LectureDraftRow = LectureRow & NarrationColumns & { draft: string }
/** A lecture draft with the narration prepared for its deck with the deployment's `speech` provider. */
export async function lectureDraft({ draft, clips, contentLocale, ...summary }: LectureDraftRow, speech: AiMedia['speech']): Promise<LectureDraft> {
  const content = JSON.parse(draft) as LectureContent
  return { ...authoredLecture(summary), ...content, narration: await narrationOf(speech, content.deck, { clips, contentLocale }) }
}

/** Who and what a change belongs to: the learning (a SQL expression over ?1, bound to `id`) that `id` of `kind` is in. */
interface ChangeOwner { kind: Published; id: string }

export abstract class AuthoringStore extends AccountRepository {
  /** The deployment's speech provider, which a lecture draft's narration is read with. */
  protected readonly speech: AiMedia['speech']

  constructor(c: RequestContext) {
    super(c)
    this.speech = c.get('aiMedia').speech
  }

  /**
   * Runs `statement` with what follows every authoring change: an audit entry when it changed a staff learning (naming the
   * connected agent that made it, if one did), publication of an own learning's changed drafts, then `read`, which reads
   * back what changed, and `also`. `owner` names the item whose learning the change belongs to.
   */
  protected async write<T>(statement: D1PreparedStatement, owner: ChangeOwner, action: AuditAction, target: string,
    { detail = null, read, also = [] }: { detail?: AuditDetails[AuditAction]; read?: D1PreparedStatement; also?: D1PreparedStatement[] } = {}) {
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

  async lecture(id: string): Promise<LectureDraft | null> {
    const row = await (await this.lectureReadBack(id)).first<LectureDraftRow>()
    return row ? lectureDraft(row, this.speech) : null
  }

  protected async lectureReadBack(id: string) {
    return this.db.prepare(`SELECT ${lectureFields}, l.draft, ${narrationColumns('l.id')} ${ofKind.lecture.from} WHERE l.id = ?3 AND ${author('read')}`)
      .bind(...await this.args(), id)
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
