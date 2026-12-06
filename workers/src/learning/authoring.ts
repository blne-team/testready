import type {
  CanvasItem, CatalogVersion, LearningInput, LearningWorkspace, LectureChange, LectureInput, LectureStatusChange, LectureRecording, ManagedLearning, MaterialDocument,
  ModuleInput, SyllabusChange, SyllabusOrder, TutorGuideDraft,
} from '@testready/shared'
import { learningLimits, newId } from '@testready/shared'
import { collectionAccess, collectionStaffAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { latestRelease } from '../catalog/repository'
import {
  appended, author, AuthoringStore, authoredLecture, authoredLectureMedia, authoredModule, citable, lectureDraft, lectureFields, lectureOrder, lectureReady,
  learningDraft, learningFields, learningOfItem, moduleFields, moduleOrder, ofKind, publication, publishedRevision, removable, roles, staffLearning, syllabusLimits, syllabusRoom,
  tables, type Kind, type LearningRow, type LectureDraftRow, type LectureRow, type ModuleRow, type Published, type Role,
} from './authoring-store'

/** The account ?1 keeps fewer own learnings than the limit `limit` binds. */
const belowOwnLimit = (limit: string) => `(SELECT COUNT(*) FROM learnings WHERE owner_id = ?1) < ${limit}`

/**
 * Authoring of learnings, their syllabus of modules and lectures, lecture canvases and tutor guides, and publishing. Staff
 * author learnings for their collection's audience: each change is audited, and learners see it once published. A learner
 * with `learning.create` authors learnings of their own, which are private to them and published as they are saved. What
 * the AI plans and drafts is read and applied by `AuthoringSources`.
 */
export class LearningAuthoring extends AuthoringStore {
  /** The staff learnings of a collection, for its managers. */
  async collectionLearnings(collectionId: string): Promise<ManagedLearning[]> {
    const { results } = await this.db.prepare(`SELECT g.id, json_extract(g.draft, '$.title') AS title, g.revision,
      ${publishedRevision('learning', 'g')} AS publishedRevision FROM learnings g
      WHERE g.collection_id = ?3 AND g.owner_id IS NULL AND ${author('read')} ORDER BY title COLLATE NOCASE, g.id`)
      .bind(...await this.args(), collectionId).all<ManagedLearning>()
    return results
  }

  /**
   * Creates a learning in a collection. A staff learning (`owned` false) needs content editing rights on the collection;
   * an own learning needs `learning.create`, a collection the author can read, and fewer own learnings than the limit.
   * The author says which: staff who also create learnings of their own choose in the place they start from. Returns the
   * learning, also when a replay finds it already made.
   */
  async createLearning(id: string, collectionId: string, input: LearningInput, owned: boolean) {
    const allowed = owned
      ? `${liveAccount('?1', learningAccess('learning.create'), '?2')} AND ${collectionAccess('?1')} AND ${belowOwnLimit('?6')}`
      : liveAccount('?1', collectionStaffAccess('content.write', 'c.id'), '?2')
    const statement = this.db.prepare(`INSERT INTO learnings (id, collection_id, owner_id, draft)
      SELECT ?3, c.id, ${owned ? '?1' : 'NULL'}, ?5 FROM collections c
      WHERE c.id = ?4 AND c.archived_at IS NULL AND ${allowed} AND ${citable('?5', 'c.id')}
      ON CONFLICT DO NOTHING`).bind(...await this.args(), id, collectionId, JSON.stringify(input), ...owned ? [learningLimits.owned] : [])
    const { row } = await this.write<LearningRow>(statement, { kind: 'learning', id }, 'learning.created', id, { read: await this.readBack('learning', id) })
    return row ? learningDraft(row) : null
  }

  /** Whether the actor may create no more learnings of their own. */
  async atOwnLimit() {
    return !!await this.db.prepare(`SELECT 1 WHERE NOT ${belowOwnLimit('?2')}`).bind(this.actor, learningLimits.owned).first()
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
    const [learning, modules, lectures, materials, banks, guide] = await this.db.batch([
      this.db.prepare(`SELECT ${learningFields}, json_object(${can.join(', ')}) AS can FROM learnings g WHERE ${readable}`).bind(...args),
      this.db.prepare(`SELECT ${moduleFields} ${ofKind.module.from} WHERE ${readable} ORDER BY ${moduleOrder}`).bind(...args),
      this.db.prepare(`SELECT ${lectureFields} ${ofKind.lecture.from} WHERE ${readable} ORDER BY ${lectureOrder}`).bind(...args),
      this.db.prepare(`SELECT m.id, m.published_revision AS revision,
        json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
        json_extract(m.publication, '$.document') AS document,
        (SELECT json_group_array(json_object('id', json_extract(section.value, '$.id'), 'locator', json_extract(section.value, '$.locator'),
          'page', json_extract(section.value, '$.page'))) FROM json_each(m.publication, '$.sections') section) AS sections
        FROM learnings g JOIN study_materials m ON m.collection_id = g.collection_id
        WHERE ${readable} AND m.published_revision IS NOT NULL ORDER BY title COLLATE NOCASE, m.id`).bind(...args),
      this.db.prepare(`SELECT r.slug, r.version, r.title FROM catalog_releases r JOIN learnings g ON g.collection_id = r.collection_id
        WHERE ${readable} AND ${latestRelease('r')} ORDER BY r.title COLLATE NOCASE, r.slug`).bind(...args),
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
      materials: (materials.results as (Omit<LearningWorkspace['materials'][number], 'sections' | 'document'> & { sections: string; document: string | null })[])
        .map(material => ({ ...material, document: material.document ? JSON.parse(material.document) as MaterialDocument : null,
          sections: (JSON.parse(material.sections) as { id: string; locator: string; page: number | null }[])
            .map(({ page, ...section }) => ({ ...section, ...(page !== null && { page }) })) })),
      banks: banks.results as LearningWorkspace['banks'],
      guide: (guide.results[0] as TutorGuideDraft | undefined) ?? null,
      can: JSON.parse(permitted) as LearningWorkspace['can'],
    }
  }

  /**
   * Publishes or withdraws one item of a staff learning at `revision`, rechecking on publishing what the item names (see
   * `publication`). Returns the item as the editor lists it (a lecture as its whole draft, with the narration its
   * publication prepared, and its learning's modules, whose `removable` it may have changed), or null when nothing changed.
   */
  async setPublished(kind: Published, id: string, revision: number, publish: boolean) {
    const key = kind === 'guide' ? 'learning_id' : 'id'
    const withdrawal = `publication = NULL, published_revision = NULL${kind === 'lecture' ? ', published_module_id = NULL' : ''}`
    const statement = this.db.prepare(`UPDATE ${tables[kind]} AS item SET ${publish ? publication[kind].set : withdrawal}
      WHERE item.${key} = ?3 AND item.revision = ?4 AND published_revision ${publish ? 'IS NOT revision' : 'IS NOT NULL'}
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ${learningOfItem(kind, '?3')} AND ${author('publish')} AND (${publish ? publication[kind].ready : '1'}))`)
      .bind(...await this.args(), id, revision)
    const action = `${kind}.${publish ? 'published' : 'withdrawn'}` as const
    const owner = { kind, id }
    const detail = { revision }
    if (kind === 'guide') {
      const { changed } = await this.write(statement, owner, action, id, { detail })
      const guide = changed && await this.guide(id)
      return guide ? { guide } : null
    }
    if (kind === 'lecture') {
      const { changed, row, also: [modules] } = await this.write<LectureDraftRow>(statement, owner, action, id,
        { detail, read: await this.lectureReadBack(id), also: [await this.learningModules(learningOfItem('lecture', '?3'), id)] })
      return changed && row
        ? { lecture: await lectureDraft(row, this.speech), modules: (modules as ModuleRow[]).map(authoredModule) } satisfies LectureStatusChange : null
    }
    const { changed, row } = await this.write<LearningRow | ModuleRow>(statement, owner, action, id, { detail, read: await this.readBack(kind, id) })
    if (!changed || !row) return null
    return kind === 'learning' ? { learning: learningDraft(row as LearningRow) } : { module: authoredModule(row as ModuleRow) }
  }

  /**
   * Deletes a learning, module or lecture with what it holds, and the tutor output learners kept on its lectures and boards,
   * when `deletable` allows it. Learners' chats about a deleted lecture stay in the learning without an anchor.
   */
  async remove(kind: Kind, id: string) {
    const { from, alias } = ofKind[kind]
    const target = `SELECT ${alias}.id ${from} WHERE ${alias}.id = ?3 AND ${removable(kind)}`
    const lectures = kind === 'lecture' ? `SELECT id FROM learning_lectures WHERE id IN (${target})`
      : kind === 'module' ? `SELECT id FROM learning_lectures WHERE module_id IN (${target})`
        : `SELECT id FROM learning_lectures WHERE learning_id IN (${target})`
    const args = [...await this.args(), id] as const
    // The audit entry is written first, on the same condition as the delete, since a deleted learning no longer says it was staff's.
    const statements = [
      this.db.prepare(`DELETE FROM tutor_canvas_outputs WHERE kind = 'lecture' AND canvas_id IN (${lectures})`).bind(...args),
      ...kind === 'learning' ? [this.db.prepare(`DELETE FROM tutor_canvas_outputs WHERE kind = 'board'
        AND canvas_id IN (SELECT id FROM learning_boards WHERE learning_id IN (${target}))`).bind(...args)] : [],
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
   * Creates a lecture, last in a module of the learning, with no recording, or saves its details at `revision`, keeping its
   * place, canvas and recording; only `orderSyllabus` moves a lecture. A recording comes only from an upload and goes only
   * by `removeMedia`: a save without `media` keeps it, and a save with `media` edits the transcript of that same
   * recording. Returns the lecture as the editor lists it with its learning's modules, also when a replayed create finds
   * it already made, or null when nothing changed.
   */
  async saveLecture(id: string, learningId: string, input: LectureInput, place: { moduleId: string } | { media: LectureRecording | undefined; revision: number }) {
    const details = JSON.stringify(input)
    const edited = `json_set(?5, '$.position', json_extract(l.draft, '$.position'),
      '$.media', json(COALESCE(?7, json_extract(l.draft, '$.media'))),
      '$.items', json(json_extract(l.draft, '$.items')), '$.deck', json(json_extract(l.draft, '$.deck')))`
    const statement = 'moduleId' in place
      ? this.db.prepare(`INSERT INTO learning_lectures (id, learning_id, module_id, draft)
        SELECT ?3, g.id, m.id, json_set(${appended('?6', { module: 'm.id' })}, '$.media', NULL, '$.items', json('[]'), '$.deck', NULL)
        FROM learnings g JOIN learning_modules m ON m.learning_id = g.id AND m.id = ?5
        WHERE g.id = ?4 AND ${author('edit')} AND ${lectureReady('?6', '?3')} AND ${syllabusRoom('0', '1', '?7', '?8')}
        ON CONFLICT DO NOTHING`).bind(...await this.args(), id, learningId, place.moduleId, details, ...syllabusLimits)
      : this.db.prepare(`UPDATE learning_lectures AS l SET revision = revision + 1, draft = ${edited}
        WHERE l.id = ?3 AND l.learning_id = ?4 AND l.revision = ?6
          AND (?7 IS NULL OR (json_extract(?7, '$.id'), json_extract(?7, '$.contentType'), json_extract(?7, '$.durationMs'))
            = (json_extract(l.draft, '$.media.id'), json_extract(l.draft, '$.media.contentType'), json_extract(l.draft, '$.media.durationMs')))
          AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = ?4 AND ${author('edit')} AND ${lectureReady(edited, 'l.id')})`)
        .bind(...await this.args(), id, learningId, details, place.revision, place.media ? JSON.stringify(place.media) : null)
    const created = 'moduleId' in place
    const { changed, row, also: [modules] } = await this.write<LectureRow & { media: string | null }>(statement, { kind: 'learning', id: learningId },
      created ? 'lecture.created' : 'lecture.updated', id,
      { read: await this.readBack('lecture', id), also: [await this.learningModules('?3', learningId)] })
    return row && (changed || created) && row.learningId === learningId
      ? { lecture: authoredLectureMedia(row), modules: (modules as ModuleRow[]).map(authoredModule) } satisfies LectureChange : null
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

  /** Saves the lecture's canvas at `revision`; returns the saved canvas, or null when nothing changed. */
  async saveLectureCanvas(id: string, items: CanvasItem[], revision: number) {
    const statement = this.db.prepare(`UPDATE learning_lectures AS l SET draft = json_set(l.draft, '$.items', json(?4)), revision = revision + 1
      WHERE l.id = ?3 AND l.revision = ?5 AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = l.learning_id AND ${author('edit')}
        AND ${lectureReady("json_set(l.draft, '$.items', json(?4))", 'l.id')})`)
      .bind(...await this.args(), id, JSON.stringify(items), revision)
    const { changed } = await this.write(statement, { kind: 'lecture', id }, 'lecture.canvas_updated', id)
    return changed ? { revision: revision + 1, items } : null
  }

  /** Attaches an uploaded recording to a staff lecture's draft at `revision`, in place of any it had. */
  async attachMedia(id: string, revision: number, media: LectureRecording) {
    return this.changeMedia(id, revision, media, 'lecture.media_attached')
  }

  /** Removes the recording from a staff lecture's draft at `revision`; a published lecture keeps playing its own. */
  async removeMedia(id: string, revision: number) {
    return this.changeMedia(id, revision, null, 'lecture.media_removed')
  }

  private async changeMedia(id: string, revision: number, media: LectureRecording | null, action: 'lecture.media_attached' | 'lecture.media_removed') {
    const statement = this.db.prepare(`UPDATE learning_lectures AS l SET draft = json_set(l.draft, '$.media', json(?4)), revision = revision + 1
      WHERE l.id = ?3 AND l.revision = ?5 AND (?4 IS NOT NULL OR json_type(l.draft, '$.media') = 'object')
        AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = l.learning_id AND g.owner_id IS NULL AND ${author('edit')}
          AND ${lectureReady("json_set(l.draft, '$.media', json(?4))", 'l.id')})`)
      .bind(...await this.args(), id, media && JSON.stringify(media), revision)
    const { changed, row } = await this.write<LectureRow & { media: string | null }>(statement, { kind: 'lecture', id }, action, id,
      { read: await this.readBack('lecture', id) })
    return changed && row ? authoredLectureMedia(row) : null
  }

  /** Whether recording `media` is the one the lecture's draft holds, when the author may read the lecture. */
  async playsMedia(id: string, media: string) {
    return !!await this.db.prepare(`SELECT 1 ${ofKind.lecture.from} WHERE l.id = ?3 AND json_extract(l.draft, '$.media.id') = ?4 AND ${author('read')}`)
      .bind(...await this.args(), id, media).first()
  }

  /** Whether the author may upload a recording to the lecture: staff learnings only. */
  async canAttachMedia(id: string) {
    return !!await this.db.prepare(`SELECT 1 ${ofKind.lecture.from} WHERE l.id = ?3 AND g.owner_id IS NULL AND ${author('edit')}`)
      .bind(...await this.args(), id).first()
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

  /** The document of a published material revision of learning ?3's collection, for slides players on its lectures. */
  async document(learningId: string, materialId: string, revision: number) {
    return this.db.prepare(`SELECT json_extract(m.publication, '$.document.id') AS id FROM learnings g JOIN study_materials m ON m.collection_id = g.collection_id
      WHERE g.id = ?3 AND m.id = ?4 AND m.published_revision = ?5 AND json_extract(m.publication, '$.document.id') IS NOT NULL AND ${author('read')}`)
      .bind(...await this.args(), learningId, materialId, revision).first<string>('id')
  }

  /** Questions of a practice set release in the learning's collection, for picking a lecture checkpoint. */
  async questions(learningId: string, { slug, version }: CatalogVersion) {
    const { results } = await this.db.prepare(`SELECT q.id, q.stem FROM catalog_questions q JOIN catalog_releases r ON r.id = q.release_id
      JOIN learnings g ON g.collection_id = r.collection_id
      WHERE g.id = ?3 AND (r.slug, r.version) = (?4, ?5) AND ${author('read')} ORDER BY q.position`)
      .bind(...await this.args(), learningId, slug, version).all<{ id: string; stem: string }>()
    return results
  }
}
