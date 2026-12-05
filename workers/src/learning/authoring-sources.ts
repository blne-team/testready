import { learningPlanLimits, lectureDraftLimits, type CanvasItem, type CatalogVersion, type MaterialReference } from '@testready/shared'
import { auditStatement } from '../platform/audit'
import type { Bindings } from '../platform/http'
import { latestRelease } from '../catalog/repository'
import {
  appended, author, AuthoringStore, lectureReady, ofKind, staffLearning, syllabusLimits, syllabusRoom, type LectureContent,
} from './authoring-store'
import type { ComposedLecture } from './lecture-composer'
import type { PlannedModule, PlanningQuestion, PlanningSection } from './planner'

/** The fields of a section `section` of material `m` that a lecture may teach from, its text cut to `chars` (0 for none). */
const sectionFields = (chars: string) => `m.id AS materialId, m.published_revision AS revision, json_extract(section.value, '$.id') AS sectionId,
  json_extract(m.publication, '$.title') AS title, json_extract(section.value, '$.locator') AS locator,
  substr(json_extract(section.value, '$.text'), 1, ${chars}) AS text,
  CASE WHEN json_extract(m.publication, '$.document.id') IS NOT NULL THEN json_extract(section.value, '$.page') END AS slide`

const questionFields = 'r.slug, r.version, q.id, q.stem'
/**
 * The order a bounded prompt reads sections and questions in: in turn from each material or practice set, keeping each
 * one's own order, so the rows within the prompt's limit come from every material or set rather than whichever sorts first.
 */
const inTurn = {
  sections: `ORDER BY ROW_NUMBER() OVER (PARTITION BY m.id ORDER BY section.key), json_extract(m.publication, '$.title') COLLATE NOCASE, m.id`,
  questions: 'ORDER BY ROW_NUMBER() OVER (PARTITION BY r.id ORDER BY q.position), r.title COLLATE NOCASE, r.slug',
}

/** A lecture draft as composing reads it: the lecture a composition is laid out for, and the sections it cites. */
function composed(revision: number, draft: string) {
  const { title, objectives, items, media, references } = JSON.parse(draft) as LectureContent
  return { revision, lecture: { title, objectives, items, media } satisfies ComposedLecture, references }
}

/**
 * What the AI and an author's written steps compose a learning from, and applying what they composed: the planner's and
 * drafter's sources within their prompt bounds (bounded here, in SQL, once), a saved plan, and a composed lecture canvas.
 */
export class AuthoringSources extends AuthoringStore {
  /** Whether the author may preview the learning's guide with the tutor: staff with preview rights on its collection. */
  async canPreviewGuide(learningId: string) {
    return !!await this.db.prepare(`SELECT 1 FROM learnings g WHERE g.id = ?3 AND ${author('previewGuide')}`)
      .bind(...await this.args(), learningId).first()
  }

  /** The gaps a saved plan `requestId` named, when that plan saved in the learning; null when it did not. */
  async planSaved(learningId: string, requestId: string) {
    const gaps = await this.db.prepare(`SELECT p.gaps FROM learning_plans p JOIN learnings g ON g.id = p.learning_id
      WHERE p.request_id = ?3 AND g.id = ?4 AND ${author('read')}`).bind(...await this.args(), requestId, learningId).first<string>('gaps')
    return gaps === null ? null : JSON.parse(gaps) as string[]
  }

  /**
   * What the planner of learning ?3 reads, within its prompt bounds: the sections of its collection's published materials
   * (as many as the material budget can show at the least share, each cut to the section bound) and the questions of its
   * collection's latest practice releases. Null when the author may not plan it.
   */
  async planningSources(learningId: string) {
    const args = [...await this.args(), learningId] as const
    const allowed = `g.id = ?3 AND ${author('plan')}`
    const [learning, sections, questions] = await this.db.batch([
      this.db.prepare(`SELECT json_extract(g.draft, '$.title') AS title, json_extract(g.draft, '$.description') AS description
        FROM learnings g WHERE ${allowed}`).bind(...args),
      this.db.prepare(`SELECT ${sectionFields('?4')} FROM learnings g JOIN study_materials m ON m.collection_id = g.collection_id,
          json_each(m.publication, '$.sections') section
        WHERE ${allowed} AND m.published_revision IS NOT NULL ${inTurn.sections} LIMIT ?5`)
        .bind(...args, learningPlanLimits.sectionChars, Math.floor(learningPlanLimits.materialChars / learningPlanLimits.minSectionChars)),
      this.db.prepare(`SELECT ${questionFields} FROM learnings g JOIN catalog_releases r ON r.collection_id = g.collection_id
        JOIN catalog_questions q ON q.release_id = r.id WHERE ${allowed} AND ${latestRelease('r')} ${inTurn.questions} LIMIT ?4`)
        .bind(...args, learningPlanLimits.questions),
    ])
    const row = learning.results[0] as { title: string; description: string } | undefined
    return row ? { ...row, sections: sections.results as PlanningSection[], questions: questions.results as PlanningQuestion[] } : null
  }

  /**
   * Saves a planned syllabus as drafts after the learning's modules, in one batch, once per `requestId`. The first statement
   * claims the request with a token of this call, after checking the author, that the whole plan fits the syllabus limits
   * and that every lecture is ready; every other insert applies only under this call's claim, so the plan saves whole or
   * not at all, and a concurrent retry saves nothing. The claim keeps the plan's `gaps` for a retry to return.
   */
  async applyPlan(learningId: string, requestId: string, modules: PlannedModule[], gaps: string[]) {
    const claim = crypto.randomUUID()
    const args = [...await this.args(), learningId, requestId, claim] as const
    const lectures = modules.flatMap(module => module.lectures.map(lecture => ({ ...lecture, moduleId: module.id })))
    const claimed = 'EXISTS (SELECT 1 FROM learning_plans WHERE request_id = ?4 AND claim = ?5)'
    // The claim rechecks, as the plan saves, that the author may still plan and that every lecture is still ready: inference
    // took time, and what it read may have changed.
    const [first] = await this.db.batch([
      this.db.prepare(`INSERT INTO learning_plans (request_id, learning_id, claim, gaps, created_at)
        SELECT ?4, g.id, ?5, ?6, ?7 FROM learnings g WHERE g.id = ?3 AND ${author('plan')} AND ${syllabusRoom('?8', '?9', '?10', '?11')}
          AND NOT EXISTS (SELECT 1 FROM json_each(?12) planned WHERE NOT (${lectureReady('planned.value', "json_extract(planned.value, '$.items')")}))
        ON CONFLICT DO NOTHING`)
        .bind(...args, JSON.stringify(gaps), Date.now(), modules.length, lectures.length, ...syllabusLimits,
          JSON.stringify(lectures.map(lecture => ({ ...lecture.input, items: lecture.items })))),
      // Each module and lecture is appended after those saved before it in the batch, so the plan keeps its order.
      ...modules.map(module => this.db.prepare(`INSERT INTO learning_modules (id, learning_id, draft)
        SELECT ?6, ?3, ${appended('?7', { learning: '?3' })} WHERE ${claimed}`)
        .bind(...args, module.id, JSON.stringify(module.input))),
      ...lectures.map(lecture => this.db.prepare(`INSERT INTO learning_lectures (id, learning_id, module_id, draft)
        SELECT ?6, ?3, ?7, json_set(${appended('?8', { module: '?7' })}, '$.media', NULL, '$.items', json(?9)) WHERE ${claimed}`)
        .bind(...args, lecture.id, lecture.moduleId, JSON.stringify(lecture.input), JSON.stringify(lecture.items))),
      auditStatement(this.db, { actor: this.actor, session: args[1], action: 'learning.planned', target: learningId,
        detail: `${modules.length} modules, ${lectures.length} lectures` }, { sql: `${claimed} AND ${staffLearning('?3')}`, args }),
      ...this.publishOwn('?1', learningId),
    ])
    return first!.meta.changes === 1
  }

  /**
   * What the drafter of lecture ?3 reads, when the author may plan its learning: the lecture draft, its learning and guide,
   * the sections it may teach from (those it cites, else those its learning cites, else every published section of the
   * collection) and the questions of the collection's latest practice releases, within the drafter's prompt bounds.
   */
  async draftingSources(lectureId: string) {
    const args = [...await this.args(), lectureId] as const
    const allowed = `l.id = ?3 AND ${author('plan')}`
    const cited = `CASE WHEN json_array_length(l.draft, '$.references') > 0 THEN l.draft
      WHEN json_array_length(g.draft, '$.references') > 0 THEN g.draft END`
    const [lecture, sections, questions] = await this.db.batch([
      this.db.prepare(`SELECT l.revision, l.draft, json_extract(g.draft, '$.title') AS learningTitle,
        json_extract(g.draft, '$.description') AS description, guide.instructions AS guide
        ${ofKind.lecture.from} LEFT JOIN learning_guides guide ON guide.learning_id = g.id WHERE ${allowed}`).bind(...args),
      this.db.prepare(`SELECT ${sectionFields('?4')} ${ofKind.lecture.from} JOIN study_materials m ON m.collection_id = g.collection_id,
          json_each(m.publication, '$.sections') section
        WHERE ${allowed} AND m.published_revision IS NOT NULL AND (${cited} IS NULL OR EXISTS (
          SELECT 1 FROM json_each(${cited}, '$.references') ref WHERE json_extract(ref.value, '$.materialId') = m.id
            AND json_extract(ref.value, '$.revision') = m.published_revision AND json_extract(ref.value, '$.sectionId') = json_extract(section.value, '$.id')))
        ${inTurn.sections} LIMIT ?5`)
        .bind(...args, lectureDraftLimits.passageChars, Math.floor(lectureDraftLimits.passageChars / lectureDraftLimits.minPassageChars)),
      this.db.prepare(`SELECT ${questionFields} ${ofKind.lecture.from} JOIN catalog_releases r ON r.collection_id = g.collection_id
        JOIN catalog_questions q ON q.release_id = r.id WHERE ${allowed} AND ${latestRelease('r')} ${inTurn.questions} LIMIT ?4`)
        .bind(...args, lectureDraftLimits.questions),
    ])
    const row = lecture.results[0] as { revision: number; draft: string; learningTitle: string; description: string; guide: string | null } | undefined
    if (!row) return null
    return {
      ...composed(row.revision, row.draft),
      learning: { title: row.learningTitle, description: row.description, guide: row.guide },
      sections: sections.results as PlanningSection[], questions: questions.results as PlanningQuestion[],
    }
  }

  /**
   * What steps an author writes for lecture ?3 may name: the lecture draft, the sections of its collection's published
   * materials that the steps cite or show (`references`, without their text), and the questions they ask, of any release
   * of the collection's practice sets. Null when the author may not edit it.
   */
  async writingSources(lectureId: string, references: (MaterialReference | { materialId: string; revision: number; page: number })[],
    questions: (CatalogVersion & { id: string })[]) {
    const args = [...await this.args(), lectureId] as const
    const allowed = `l.id = ?3 AND ${author('edit')}`
    const [lecture, sections, asked] = await this.db.batch([
      this.db.prepare(`SELECT l.revision, l.draft ${ofKind.lecture.from} WHERE ${allowed}`).bind(...args),
      this.db.prepare(`SELECT ${sectionFields('0')} ${ofKind.lecture.from}
          JOIN json_each(?4) wanted JOIN study_materials m ON m.id = json_extract(wanted.value, '$.materialId')
            AND m.collection_id = g.collection_id AND m.published_revision = json_extract(wanted.value, '$.revision'),
          json_each(m.publication, '$.sections') section
        WHERE ${allowed} AND (json_extract(wanted.value, '$.sectionId') = json_extract(section.value, '$.id')
          OR json_extract(wanted.value, '$.page') = json_extract(section.value, '$.page'))`).bind(...args, JSON.stringify(references)),
      this.db.prepare(`SELECT r.slug, r.version, q.id, q.stem ${ofKind.lecture.from} JOIN json_each(?4) wanted
          JOIN catalog_releases r ON r.collection_id = g.collection_id AND (r.slug, r.version) = (json_extract(wanted.value, '$.slug'), json_extract(wanted.value, '$.version'))
          JOIN catalog_questions q ON q.release_id = r.id AND q.id = json_extract(wanted.value, '$.id')
        WHERE ${allowed}`).bind(...args, JSON.stringify(questions)),
    ])
    const row = lecture.results[0] as { revision: number; draft: string } | undefined
    if (!row) return null
    return { ...composed(row.revision, row.draft), sections: sections.results as PlanningSection[], questions: asked.results as PlanningQuestion[] }
  }

  /**
   * Replaces the lecture canvas at `revision` with a composed one and the sections it cites, when the author may `role` it:
   * plan for the AI drafter, edit for steps an author writes. Returns the saved draft, or null when nothing changed.
   */
  async applyLectureDraft(id: string, revision: number, items: CanvasItem[], references: MaterialReference[], role: 'plan' | 'edit') {
    const statement = this.db.prepare(`UPDATE learning_lectures AS l
      SET draft = json_set(l.draft, '$.items', json(?4), '$.references', json(?6)), revision = revision + 1
      WHERE l.id = ?3 AND l.revision = ?5 AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = l.learning_id AND ${author(role)}
        AND ${lectureReady("json_set(l.draft, '$.references', json(?6))", '?4')})`)
      .bind(...await this.args(), id, JSON.stringify(items), revision, JSON.stringify(references))
    const { changed } = await this.write(statement, { kind: 'lecture', id }, role === 'plan' ? 'lecture.drafted' : 'lecture.steps_written', id)
    return changed ? this.lecture(id) : null
  }

  /** The text of published material sections of learning ?3's collection, for writing its lectures. */
  async sectionTexts(learningId: string, references: MaterialReference[]) {
    const { results } = await this.db.prepare(`SELECT m.id AS materialId, m.published_revision AS revision,
        json_extract(section.value, '$.id') AS sectionId, json_extract(m.publication, '$.title') AS title,
        json_extract(section.value, '$.locator') AS locator, json_extract(section.value, '$.text') AS text
      FROM learnings g JOIN json_each(?4) ref JOIN study_materials m ON m.id = json_extract(ref.value, '$.materialId')
        AND m.collection_id = g.collection_id AND m.published_revision = json_extract(ref.value, '$.revision')
      JOIN json_each(m.publication, '$.sections') section ON json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')
      WHERE g.id = ?3 AND ${author('read')}
      ORDER BY ref.key`).bind(...await this.args(), learningId, JSON.stringify(references)).all<PlanningSection>()
    return results
  }
}

/** Forgets saved plan requests past their replay window; a retry after it plans again. */
export async function removeExpiredPlans(env: Bindings) {
  await env.DB.prepare('DELETE FROM learning_plans WHERE created_at < ?').bind(Date.now() - learningPlanLimits.replayMs).run()
}
