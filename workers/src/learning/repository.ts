import {
  boardAfterSteps, lessonPageText, reachableSteps, reachedOnPage, type CatalogVersion, type ItemResponse, type LectureInput, type LessonObject, type LessonPage, type MaterialReference,
} from '@testready/shared'
import { checkpointReleaseMatches } from '../catalog/repository'
import { slotAnswers } from '../catalog/attempts'
import { collectionAccess, collectionStaffAccess, contentAccess, learningAccess, liveAccount, materialAccess, previewItem, type ContentReach } from '../platform/access-sql'
import { referencedSection, sectionRows } from '../catalog/citations'
import { learningFrom, learningRead, lectureFrom, lectureRead, readableLearning, visibleLecture } from '../platform/learning-visibility'
import { AccountRepository } from '../platform/request'
import { lessonObjectsOf, lessonStepsOf } from '../platform/lesson-pages'

/**
 * An own learning's owner (the `actor` of `liveAccount`) may still use it as an author: its collection is live and its
 * audience still includes them, so losing access to a collection also ends access to its content through the editor.
 */
export const ownerAuthor = (g = 'g') => `${g}.owner_id = actor.id AND EXISTS (SELECT 1 FROM collections owned
  WHERE owned.id = ${g}.collection_id AND ${collectionAccess('actor.id', 'owned')})`

/** Who may open a learning's editor: staff with content rights on its collection, or the account that owns it. */
export const learningEditor = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')}))`

/** The learner ?1's progress `lp` on lecture `l` at its published revision; a position at an earlier one no longer counts. */
const publishedProgress = 'lecture_progress lp WHERE lp.lecture_id = l.id AND lp.user_id = ?1 AND lp.revision = l.published_revision'
/**
 * The learner ?1's lesson attempt `la` at lecture `l`'s published revision, with its question stops `i` and their answers
 * `x`: their answers to the lesson's question stops at that revision.
 */
const lessonAnswers = `attempts la JOIN attempt_items i ON (i.user_id, i.attempt_id) = (la.user_id, la.id) JOIN ${slotAnswers()}
  WHERE (la.user_id, la.lesson_lecture_id, la.lesson_revision) = (?1, l.id, l.published_revision)`
/** The learner ?1's first correct answer to each question stop of lecture `l` at its published revision, as a JSON array: the stops they answered. */
const solvedAnswers = `(SELECT json_group_array(json_object('questionId', i.question_id, 'response', json(x.response), 'aiFeedback', x.ai_feedback))
  FROM ${lessonAnswers} AND x.correct = 1 AND x.submission_order = (SELECT MIN(first.submission_order) FROM attempt_answers first
    WHERE (first.user_id, first.attempt_id, first.position, first.correct) = (x.user_id, x.attempt_id, x.position, 1)))`
type SolvedAnswer = { questionId: string; response: ItemResponse; aiFeedback: string | null }
/** The question stops the learner answered, from their `solvedAnswers`. */
const solvedOf = (solved: string) => (JSON.parse(solved) as SolvedAnswer[]).map(answer => answer.questionId)
/** The learner ?1 practises with release `r` of collection `c`: through the audience, or its set is a preview item. */
const practiceRead = contentAccess('?1', 'c', previewItem('c', 'practice_set', 'r.slug'))
/**
 * The release `r` of the practice set lecture `l`'s published checkpoint uses, in the lecture's collection `c`: the one it
 * was published with, when the learner may practise with it; otherwise the lecture has no checkpoint for them.
 */
export const lecturePracticeRelease = `r.collection_id = c.id
  AND ${checkpointReleaseMatches('l.publication', 'r.slug', 'r.version')}
  AND ${practiceRead}`

/** The cited sections of `publication`, as collection materials `m` and their `section`s. */
const referenceJoins = (publication: string, start: 'JOIN' | 'FROM' = 'JOIN') => `${start} json_each(${publication}, '$.references') ref
  JOIN materials m ON m.collection_id IS NOT NULL JOIN ${sectionRows} ON ${referencedSection('ref')}`
/**
 * The cited material `m` is one the learner ?1 can read: through the audience, or as a preview item unless `reach` is the
 * audience alone. A section the learner cannot read is an unavailable source.
 */
const sourceReadable = (reach: ContentReach = 'preview') => materialAccess('m', '?1', reach, 'NULL')
/** The sections `publication` cites that the tutor may teach from: those in collections whose audience includes the learner. */
const readableReferences = (publication: string) => `(SELECT json_group_array(json(ref.value) ORDER BY ref.key)
  ${referenceJoins(publication, 'FROM')} WHERE ${sourceReadable('audience')})`

/**
 * Every piece of tutor evidence in the JSON array `evidence` still rests on what the learner `user` can read: a section that
 * `cited` (a learning's or lecture's publication) cites, in a live collection whose audience includes them, or a section of
 * their own material in learning `learning`. Learning conversations, tutor proposals and the tutor items kept on boards
 * check their evidence with it.
 */
export const evidenceReadable = (evidence: string, cited: string, learning: string, user = '?1') => `NOT EXISTS (
  SELECT 1 FROM json_each(${evidence}) e WHERE NOT EXISTS (
    SELECT 1 FROM materials m JOIN ${sectionRows}
    WHERE ${referencedSection('e')} AND ${materialAccess('m', user, 'preview', learning)}
      AND (m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(${cited}, '$.references') ref WHERE ${referencedSection('ref')}))))`

/**
 * SQL: the teaching turn `t` was given (`t.revisions`, its `TeachingRevisions`) is unchanged for learner `user`: its lecture,
 * when it had one, is still published at that revision where they see it, and the guide of that lecture's learning, or
 * else of learning `learning` (a SQL expression; NULL for none), is still at the guide revision it had.
 */
export const teachingUnchanged = (user: string, learning: string) => `(CASE WHEN json_extract(t.revisions, '$.lectureId') IS NULL
  THEN (SELECT published_revision FROM learning_guides WHERE learning_id = ${learning}) IS json_extract(t.revisions, '$.guideRevision')
  ELSE EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = json_extract(t.revisions, '$.lectureId')
    AND l.published_revision = json_extract(t.revisions, '$.lectureRevision') AND ${visibleLecture('l', user)}
    AND (SELECT published_revision FROM learning_guides WHERE learning_id = l.learning_id) IS json_extract(t.revisions, '$.guideRevision')) END)`

/** What a question about the learner's place in a published lesson gets of it (`lessonAtStatements`). */
export interface LessonAt {
  /** How many of the lesson's steps the learner can reach (`reachableSteps`), and how many it has. */
  reachable: number
  total: number
  /** The objects the steps on the learner's board leave there. */
  visible: string[]
  /** The text of the page holding the learner's step, as far as they can reach it (`lessonPageText`). */
  text: string
  /** The lesson's objects among those asked for, by id. */
  objects: Map<string, LessonObject>
}

/** The `LessonAt` of step `step` from the results of `lessonAtStatements`, for a learner who answered the stops `solved`. */
function lessonAt([steps, holding, objects]: unknown[][], step: number, solved: readonly string[]): LessonAt {
  const rows = steps as { page: string; ask: string | null; ops: string | null }[]
  const reachable = reachableSteps(rows, question => solved.includes(question))
  const played = rows.slice(0, step).map(row => ({ page: row.page, ops: JSON.parse(row.ops!) as LessonPage['steps'][number]['ops'] }))
  const page = holding![0] ? JSON.parse((holding![0] as { page: string }).page) as LessonPage : null
  return {
    reachable, total: rows.length,
    visible: boardAfterSteps(played, step, rows[0]?.page ?? '').visible,
    text: page ? lessonPageText(page, reachedOnPage(page.steps.length, rows.findIndex(row => row.page === page.id), reachable), solved) : '',
    objects: new Map((objects as { object: string }[]).map(row => JSON.parse(row.object) as LessonObject).map(object => [object.id, object])),
  }
}

interface LectureTeachingContext {
  id: string
  learningId: string
  revision: number
  publication: LectureInput
  instructions: string | null
  guideRevision: number | null
  /** The question stops of the published lesson the learner has answered correctly. */
  solved: string[]
  /** The part of the lesson the question needs, when it asks about the learner's place in it. */
  lesson?: LessonAt
}

interface LearningTeachingContext {
  id: string
  title: string
  description: string
  references: MaterialReference[]
  instructions: string | null
  guideRevision: number | null
}

/** Lecture `l` is lecture ?3 of learning ?4: a learner reaches a lecture only through its learning. */
const lectureIn = 'l.id = ?3 AND l.learning_id = ?4'
export class LearningRepository extends AccountRepository {
  /**
   * The sections the objects of a published lecture's lesson cite, while the learner reads the lecture; null when they do
   * not. A reader opens an object's citation within them (`POST /tools/citations`).
   */
  async lessonCitations(learningId: string, id: string): Promise<MaterialReference[] | null> {
    const row = await this.db.prepare(`SELECT (SELECT json_group_array(json(cite.value)) FROM ${lessonObjectsOf('l.id', 'publication')}
        JOIN json_each(object.value, '$.cites') cite) AS cites
      ${lectureFrom} WHERE ${lectureIn} AND ${lectureRead()}`)
      .bind(...await this.args(), id, learningId).first<{ cites: string }>()
    return row && JSON.parse(row.cites) as MaterialReference[]
  }

  /** What the tutor teaches from in one learning: its description, its cited sections that are still readable, and its guide. */
  async learningTeaching(id: string, operation: 'learning.read' | 'ai.learning_explain' = 'ai.learning_explain'): Promise<LearningTeachingContext | null> {
    const row = await this.db.prepare(`SELECT g.id, json_extract(g.publication, '$.title') AS title,
      json_extract(g.publication, '$.description') AS description, guide.publication AS instructions,
      guide.published_revision AS guideRevision, ${readableReferences('g.publication')} AS referencesJson
      ${learningFrom} LEFT JOIN learning_guides guide ON guide.learning_id = g.id
      WHERE g.id = ?3 AND ${learningRead(operation, 'audience')}`).bind(...await this.args(), id)
      .first<Omit<LearningTeachingContext, 'references'> & { referencesJson: string }>()
    if (!row) return null
    const { referencesJson, ...learning } = row
    return { ...learning, references: JSON.parse(referencesJson) as MaterialReference[] }
  }

  /** The cited sections of a published lecture of the learning the tutor may teach from, or null when the learner cannot read it. */
  async lectureReferences(learningId: string, id: string): Promise<MaterialReference[] | null> {
    const row = await this.db.prepare(`SELECT ${readableReferences('l.publication')} AS referencesJson ${lectureFrom}
      WHERE ${lectureIn} AND ${lectureRead('ai.learning_explain', 'audience')}`).bind(...await this.args(), id, learningId).first<string>('referencesJson')
    return row === null ? null : JSON.parse(row) as MaterialReference[]
  }

  /**
   * What the tutor teaches from on a published lecture of the learning: its details, its readable cited sections, its
   * guide and the learner's answered question stops, and with `at` the part of its lesson a question about the learner's
   * place in it needs (`LessonAt`), never the whole lesson.
   */
  async lectureTeaching(learningId: string, id: string, at?: { step: number; objects: readonly string[] }): Promise<LectureTeachingContext | null> {
    const args = [...await this.args(), id, learningId] as const
    const where = `${lectureIn} AND ${lectureRead('learning.read', 'audience')}`
    const [found, ...lesson] = await this.db.batch([
      this.db.prepare(`SELECT l.id, l.learning_id AS learningId, l.published_revision AS revision,
        json_remove(l.publication, '$.lesson', '$.references') AS publication,
        guide.publication AS instructions, guide.published_revision AS guideRevision, ${readableReferences('l.publication')} AS referencesJson,
        ${solvedAnswers} AS solvedJson
        ${lectureFrom} LEFT JOIN learning_guides guide ON guide.learning_id = g.id WHERE ${where}`).bind(...args),
      ...at ? this.lessonAtStatements(where, args, at.step, at.objects) : [],
    ])
    const row = found!.results[0] as (Omit<LectureTeachingContext, 'publication' | 'solved' | 'lesson'> & { publication: string; referencesJson: string; solvedJson: string }) | undefined
    if (!row) return null
    const { referencesJson, solvedJson, publication, ...lecture } = row
    const solved = solvedOf(solvedJson)
    return {
      ...lecture, solved,
      publication: { ...JSON.parse(publication) as Omit<LectureInput, 'references'>, references: JSON.parse(referencesJson) as MaterialReference[] },
      ...at && { lesson: lessonAt(lesson.map(result => result.results), at.step, solved) },
    }
  }

  /**
   * The statements reading what `lessonAt` needs of the published lesson of the lecture `l` that `where` (bound with
   * `args`) selects, at step `step`: its steps' questions and pages in playing order, with the actions of the first `step`
   * of them; the page holding that step (the first step's at step 0); and its objects among `objects`.
   */
  private lessonAtStatements(where: string, args: readonly unknown[], step: number, objects: readonly string[]) {
    const next = args.length + 1
    const ordered = 'ROW_NUMBER() OVER (ORDER BY page.position, step.key)'
    const steps = `${lectureFrom} JOIN ${lessonStepsOf('l.id', 'publication')} WHERE ${where}`
    return [
      this.db.prepare(`SELECT page.id AS page, json_extract(step.value, '$.ask') AS ask,
        CASE WHEN ${ordered} <= ?${next} THEN json_extract(step.value, '$.ops') END AS ops ${steps} ORDER BY page.position, step.key`)
        .bind(...args, step),
      this.db.prepare(`SELECT page.page FROM lecture_pages page WHERE page.copy = 'publication' AND (page.lecture_id, page.position) IN (
          SELECT lecture, position FROM (SELECT l.id AS lecture, page.position, ${ordered} AS number ${steps}) WHERE number = ?${next})`)
        .bind(...args, Math.max(step, 1)),
      this.db.prepare(`SELECT object.value AS object ${lectureFrom} JOIN ${lessonObjectsOf('l.id', 'publication')}
        WHERE ${where} AND json_extract(object.value, '$.id') IN (SELECT value FROM json_each(?${next}))`).bind(...args, JSON.stringify(objects)),
    ]
  }

  /**
   * The lecture whose checkpoint holds a Practice Tutor question: preferring the lecture that started the attempt
   * (`origin`), then the earliest such lecture the learner can read; with its guide, its readable cited sections, and the
   * learner's place in its lesson and answered question stops.
   */
  private async checkpointLecture(practice: CatalogVersion, questionId: string, origin: string | null) {
    const row = await this.db.prepare(`SELECT guide.publication AS instructions, guide.published_revision AS guideRevision,
      l.id, l.published_revision AS lectureRevision, ${readableReferences('l.publication')} AS referencesJson,
      (SELECT lp.step FROM ${publishedProgress}) AS step, ${solvedAnswers} AS solved
      ${lectureFrom} LEFT JOIN learning_guides guide ON guide.learning_id = g.id
      WHERE ${checkpointReleaseMatches('l.publication', '?3', '?4')}
        AND EXISTS (SELECT 1 FROM json_each(l.publication, '$.practice.questionIds') q WHERE q.value = ?5)
        AND ${visibleLecture()} AND ${readableLearning('g', 'c', '?1', 'audience')}
        AND ${liveAccount('?1', learningAccess('ai.practice_explain'), '?2')}
      ORDER BY l.id IS ?6 DESC, l.id LIMIT 1`)
      .bind(...await this.args(), practice.slug, practice.version, questionId, origin)
      .first<{ instructions: string | null; guideRevision: number | null; id: string; lectureRevision: number; referencesJson: string; step: number | null; solved: string }>()
    return row && { ...row, references: JSON.parse(row.referencesJson) as MaterialReference[] }
  }

  /** The sections a Practice Tutor question may cite: those of its checkpoint's lecture (`checkpointLecture`), or none. */
  async practiceReferences(practice: CatalogVersion, questionId: string, origin: string | null): Promise<MaterialReference[]> {
    return (await this.checkpointLecture(practice, questionId, origin))?.references ?? []
  }

  /**
   * The teaching a Practice Tutor question gets from its checkpoint's lecture (`checkpointLecture`): its guide, its cited
   * sections, and the text of the page of its lesson the learner is at, as far as they can reach it.
   */
  async practiceTeaching(practice: CatalogVersion, questionId: string, origin: string | null) {
    const row = await this.checkpointLecture(practice, questionId, origin)
    // The lesson at the learner's place in it, at the revision the row read; the row decided their access.
    const step = row?.step ?? 0
    const lesson = row && lessonAt((await this.db.batch(this.lessonAtStatements('l.id = ?3 AND l.published_revision = ?4',
      [...await this.args(), row.id, row.lectureRevision], step, []))).map(result => result.results), step, solvedOf(row.solved))
    return {
      id: row?.id ?? null, lectureRevision: row?.lectureRevision ?? null, guideRevision: row?.guideRevision ?? null,
      instructions: row?.instructions ?? null, references: row?.references ?? [], lesson: lesson ? lesson.text : null,
    }
  }
}
