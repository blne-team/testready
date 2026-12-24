import type {
  CatalogVersion, ItemResponse, LearnerLessonPages, LearningCollection, LearningCollectionPage, LearningHome, LearningMaterial, LearningPage,
  LearningOverview, LearningSummary, LectureAttempt, LectureInput, LectureRead, Item, LectureSummary, LessonAnswer, LessonDocument,
  LessonHeader, LessonObject, LessonPage, LessonPosition, MaterialFile, MaterialReference,
} from '@testready/shared'
import {
  boardAfterSteps, learnerLesson, learningLimits, lessonAnswer, lessonAnswerLimits, lessonPageText, lessonQuestion, reachableSteps,
  reachedOnPage, newId, pageLimits, viewerPage,
} from '@testready/shared'
import { gradeResponse, type JudgeRefusal, type WrittenAnswerJudge } from '../catalog/grading'
import { siteMedia } from '../ai/capabilities'
import { checkpointReleaseMatches } from '../catalog/repository'
import { attemptProgress, slotAnswers } from '../catalog/attempts'
import { collectionAccess, collectionStaffAccess, contentAccess, learningAccess, liveAccount, materialAccess, previewItem, type ContentReach } from '../platform/access-sql'
import { referencedSection, sectionRows } from '../catalog/citations'
import { ownMaterialFields, ownMaterialOf } from '../catalog/materials'
import { announcedLecture, learningFrom, learningRead, lectureFrom, lectureRead, paidLecture, paidModule, readableLearning, visibleLecture, visibleModule } from '../platform/learning-visibility'
import { pageOf, type RequestContext } from '../platform/http'
import { AccountRepository, afterCursor, sortCursor, sortCursorOf, type SortCursor } from '../platform/request'
import { lessonObjectsOf, lessonPagesOf, lessonPagesPage, lessonStepsOf, lessonStopsOf, type LessonPageRow } from '../platform/lesson-pages'
import { narrationColumn, narrationOf, type NarrationVoice } from './narration-clips'

/**
 * An own learning's owner (the `actor` of `liveAccount`) may still use it as an author: its collection is live and its
 * audience still includes them, so losing access to a collection also ends access to its content through the editor.
 */
export const ownerAuthor = (g = 'g') => `${g}.owner_id = actor.id AND EXISTS (SELECT 1 FROM collections owned
  WHERE owned.id = ${g}.collection_id AND ${collectionAccess('actor.id', 'owned')})`

/** Who may open a learning's editor: staff with content rights on its collection, or the account that owns it. */
export const learningEditor = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')}))`

const learningFields = `g.id, g.collection_id AS collectionId, c.title AS collectionTitle, g.owner_id IS NOT NULL AS owned,
  json_extract(g.publication, '$.title') AS title, json_extract(g.publication, '$.description') AS description`
const lectureFields = `l.id, l.learning_id AS learningId, l.published_module_id AS moduleId, l.published_revision AS revision,
  json_extract(l.publication, '$.title') AS title, json_extract(l.publication, '$.position') AS position`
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
/** Whether the learner answered a question stop, from their `solvedAnswers`. */
function solvedIn(solved: string): (question: string) => boolean {
  const answered = new Set(solvedOf(solved))
  return question => answered.has(question)
}

/** The learner's answered question stops of `lesson`, by question id, from their recorded correct answers. */
function answeredStops(lesson: LessonDocument, solved: string): LessonPosition['answers'] {
  return Object.fromEntries((JSON.parse(solved) as SolvedAnswer[]).flatMap(({ questionId, response, aiFeedback }) => {
    const question = lessonQuestion(lesson, questionId)
    return question ? [[questionId, lessonAnswer(question.item, response, { correct: true, ...aiFeedback !== null && { aiFeedback } })]] : []
  }))
}
/** The learner ?1 practises with release `r` of collection `c`: through the audience, or its set is a preview item. */
const practiceRead = contentAccess('?1', 'c', previewItem('c', 'practice_set', 'r.slug'))
/**
 * The release `r` of the practice set lecture `l`'s published checkpoint uses, in the lecture's collection `c`: the one it
 * was published with, when the learner may practise with it; otherwise the lecture has no checkpoint for them.
 */
export const lecturePracticeRelease = `r.collection_id = c.id
  AND ${checkpointReleaseMatches('l.publication', 'r.slug', 'r.version')}
  AND ${practiceRead}`

const materialFields = `section.id, m.id AS materialId, m.published_revision AS revision,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition, json_extract(m.publication, '$.sourceUrl') AS sourceUrl,
  section.locator, section.page, section.start, json_extract(m.publication, '$.file') AS file, section.position`
type MaterialRow = Omit<LearningMaterial, 'file' | 'page' | 'start' | 'viewerPage'>
  & { file: string | null; page: number | null; start: number | null; position: number }
/** A cited section as a learning lists it, with its page or moment, its material's original, and where a viewer shows it. */
function learningMaterial({ file: fileJson, page, start, position, ...section }: MaterialRow): LearningMaterial {
  const file = fileJson ? JSON.parse(fileJson) as MaterialFile : null
  return { ...section, ...(page !== null && { page }), ...(start !== null && { start }), file, viewerPage: viewerPage({ file }, { page: page ?? undefined }, position) }
}
/** The cited sections of `publication`, as collection materials `m` and their `section`s. */
const referenceJoins = (publication: string, start: 'JOIN' | 'FROM' = 'JOIN') => `${start} json_each(${publication}, '$.references') ref
  JOIN materials m ON m.collection_id IS NOT NULL JOIN ${sectionRows} ON ${referencedSection('ref')}`
/**
 * The cited material `m` is one the learner ?1 can read: through the audience, or as a preview item unless `reach` is the
 * audience alone. A section the learner cannot read is an unavailable source.
 */
const sourceReadable = (reach: ContentReach = 'preview') => materialAccess('m', '?1', reach, 'NULL')
const sourceRead = sourceReadable()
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

type SummaryRow = Omit<LearningSummary, 'owned'> & { owned: number }
/** The orders of the learner's learnings (by collection, staff learnings first, then title) and of the collections. */
const learningOrder = ['c.title COLLATE NOCASE', 'c.id', 'g.owner_id IS NOT NULL', "json_extract(g.publication, '$.title') COLLATE NOCASE", 'g.id']
const collectionOrder = ['c.title COLLATE NOCASE', 'c.id']
/** The `cursor` query value of a page of learnings, or of collections (`sortCursor`). */
export const learningCursor = (value: string | undefined) => sortCursor(value, learningOrder.length)
export const collectionCursor = (value: string | undefined) => sortCursor(value, collectionOrder.length)
/** Lecture `l` is lecture ?3 of learning ?4: a learner reaches a lecture only through its learning. */
const lectureIn = 'l.id = ?3 AND l.learning_id = ?4'
type LectureRow = Omit<LearningOverview['lectures'][number], 'completed' | 'started'> & { completed: number; started: number }
/**
 * What a lesson's pages are read with: the published revision, its header (JSON), the clips its lecture claims and the
 * learner's `solvedAnswers`.
 */
type PagesContext = { revision: number; lesson: string; clips: string; solved: string }

export class LearningRepository extends AccountRepository {
  /** The site's speech provider, which a lecture's prepared narration is read with. */
  private readonly speech: () => Promise<NarrationVoice | undefined>

  constructor(c: RequestContext) {
    super(c)
    this.speech = async () => (await siteMedia(c)).speech
  }

  /**
   * The first page of the learnings the account can open and of the collections it can create a learning of its own from,
   * in one batch.
   */
  async home(): Promise<LearningHome> {
    const [learnings, collections] = await this.db.batch([await this.learningsPage(null), await this.collectionsPage(null)])
    const learningPage = this.learnings(learnings!.results as SummaryRow[])
    const collectionPage = this.collections(collections!.results as LearningCollection[])
    return { ...learningPage, collections: collectionPage.collections, nextCollectionsCursor: collectionPage.nextCursor }
  }

  /** A page of the learnings the account can open, by collection, its staff learnings before its own, after `cursor`. */
  async learningPage(cursor: SortCursor | null): Promise<LearningPage> {
    return this.learnings((await (await this.learningsPage(cursor)).all<SummaryRow>()).results)
  }

  /** A page of the collections the account can create a learning of its own from, by title, after `cursor`. */
  async collectionPage(cursor: SortCursor | null): Promise<LearningCollectionPage> {
    return this.collections((await (await this.collectionsPage(cursor)).all<LearningCollection>()).results)
  }

  private async learningsPage(cursor: SortCursor | null) {
    const after = afterCursor(learningOrder, cursor)
    return this.db.prepare(`SELECT ${learningFields} ${learningFrom} WHERE ${learningRead()} AND ${after.sql}
      ORDER BY ${learningOrder.join(', ')} LIMIT ${pageLimits.learnings + 1}`)
      .bind(...await this.args(), ...after.args)
  }

  private learnings(rows: SummaryRow[]): LearningPage {
    const { page, last } = pageOf(rows, pageLimits.learnings)
    return {
      learnings: page.map(row => ({ ...row, owned: row.owned === 1 })),
      nextCursor: last ? sortCursorOf(last.collectionTitle, last.collectionId, last.owned, last.title, last.id) : null,
    }
  }

  private async collectionsPage(cursor: SortCursor | null) {
    const after = afterCursor(collectionOrder, cursor)
    return this.db.prepare(`SELECT c.id, c.title FROM collections c WHERE ${collectionAccess('?1')}
      AND ${liveAccount('?1', learningAccess('learning.create'), '?2')} AND ${after.sql}
      ORDER BY ${collectionOrder.join(', ')} LIMIT ${pageLimits.learningCollections + 1}`).bind(...await this.args(), ...after.args)
  }

  private collections(rows: LearningCollection[]): LearningCollectionPage {
    const { page, last } = pageOf(rows, pageLimits.learningCollections)
    return { collections: page, nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  async overview(id: string): Promise<LearningOverview | null> {
    const args = [...await this.args(), id] as const
    const attempt = attemptProgress('a')
    const where = `g.id = ?3 AND ${learningRead()}`
    const modulesOf = (shown: string) => `SELECT m.id, m.learning_id AS learningId,
      json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.position') AS position,
      json_extract(m.publication, '$.description') AS description, m.published_revision AS revision
      FROM learning_modules m JOIN learnings g ON g.id = m.learning_id JOIN collections c ON c.id = g.collection_id
      WHERE ${where} AND ${shown} ORDER BY position, title COLLATE NOCASE, m.id`
    const [details, modules, paidModules, lectures, paidLectures, upcoming, sections, boards, materials, attempts] = await this.db.batch([
      this.db.prepare(`SELECT ${learningFields}, g.published_revision AS revision, c.paid_note AS paidNote,
        ${liveAccount('?1', learningEditor(), '?2')} AS canEdit ${learningFrom} WHERE ${where}`).bind(...args),
      this.db.prepare(modulesOf(visibleModule('m'))).bind(...args),
      this.db.prepare(modulesOf(paidModule('m'))).bind(...args),
      this.db.prepare(`SELECT ${lectureFields}, EXISTS (SELECT 1 FROM ${publishedProgress} AND lp.completed) AS completed,
        EXISTS (SELECT 1 FROM ${publishedProgress} AND lp.step > 0) AS started
        ${lectureFrom} WHERE ${where} AND ${visibleLecture()} ORDER BY position, title COLLATE NOCASE, l.id`).bind(...args),
      this.db.prepare(`SELECT ${lectureFields} ${lectureFrom} WHERE ${where} AND ${paidLecture()} ORDER BY position, title COLLATE NOCASE, l.id`).bind(...args),
      this.db.prepare(`SELECT l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision,
        json_extract(l.draft, '$.title') AS title, json_extract(l.draft, '$.position') AS position
        ${lectureFrom} WHERE ${where} AND ${announcedLecture()} ORDER BY position, title COLLATE NOCASE, l.id`).bind(...args),
      this.db.prepare(`SELECT ${materialFields} ${learningFrom} ${referenceJoins('g.publication')}
        WHERE ${where} AND ${sourceRead} ORDER BY ref.key`).bind(...args),
      this.db.prepare(`SELECT b.id, b.title, b.goal, b.details_revision AS detailsRevision FROM learning_boards b
        JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE b.user_id = ?1 AND b.lecture_id IS NULL AND ${where} ORDER BY b.id DESC`).bind(...args),
      this.db.prepare(`SELECT ${ownMaterialFields} FROM materials m JOIN learnings g ON g.id = m.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE m.user_id = ?1 AND m.publication IS NOT NULL AND ${where} ORDER BY title COLLATE NOCASE, m.id`).bind(...args),
      this.db.prepare(`SELECT a.id, a.lecture_id AS lectureId, ${attempt.status} AS status, a.updated_at AS updatedAt,
        ${attempt.answered} AS answered, ${attempt.correct} AS correct, ${attempt.questionCount} AS questionCount
        FROM attempts a JOIN learning_lectures l ON l.id = a.lecture_id
        JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE a.user_id = ?1 AND ${where} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?4`).bind(...args, learningLimits.checkpointAttempts),
    ])
    const found = details.results[0] as (SummaryRow & { revision: number; canEdit: number; paidNote: string }) | undefined
    if (!found) return null
    const { paidNote, ...row } = found
    const paid = paidModules.results as LearningOverview['modules']
    return {
      ...row, owned: row.owned === 1, canEdit: row.canEdit === 1,
      paid: paid.length ? { note: paidNote, modules: paid, lectures: paidLectures.results as LectureSummary[] } : null,
      modules: modules.results as LearningOverview['modules'],
      lectures: (lectures.results as LectureRow[]).map(lecture => ({ ...lecture, completed: lecture.completed === 1, started: lecture.started === 1 })),
      upcoming: upcoming.results as LectureSummary[],
      sections: (sections.results as MaterialRow[]).map(learningMaterial),
      boards: boards.results as LearningOverview['boards'],
      materials: (materials.results as { id: string; title: string; file: string | null }[]).map(ownMaterialOf),
      attempts: attempts.results as LectureAttempt[],
    }
  }

  /**
   * A published lecture with its lesson's header and first page of pages, and the step the learner left its lesson at,
   * at that revision; null when they cannot read it.
   */
  async lecture(learningId: string, id: string): Promise<Omit<LectureRead, 'board'> | null> {
    const args = [...await this.args(), id, learningId] as const
    const where = `${lectureIn} AND ${lectureRead()}`
    const [found, pages] = await this.db.batch([
      this.db.prepare(`SELECT ${lectureFields},
        json_extract(l.publication, '$.objectives') AS objectives, json_extract(l.publication, '$.lesson') AS lesson,
        (SELECT json_object('slug', r.slug, 'version', r.version, 'title', r.title)
          FROM catalog_releases r WHERE ${lecturePracticeRelease}
          AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}) AS practice,
        (SELECT lp.step FROM ${publishedProgress}) AS step, ${narrationColumn('l.id')}, ${solvedAnswers} AS solved
        ${lectureFrom} WHERE ${where}`).bind(...args),
      this.lessonPagesStatement(where, args, -1),
    ])
    const row = found!.results[0] as (LectureSummary & PagesContext & { objectives: string; practice: string | null; step: number | null }) | undefined
    if (!row) return null
    const { lesson: header, practice, step, clips, solved, ...lecture } = row
    const lesson = await this.learnerPages({ revision: lecture.revision, lesson: header, clips, solved }, pages!.results as LessonPageRow[])
    return {
      lecture: { ...lecture, lesson: JSON.parse(header) as LessonHeader, practice: practice && JSON.parse(practice) },
      lesson, step,
    }
  }

  /**
   * The page of the lesson's pages of the published lecture after page position `after`, as the learner reads them, at the
   * revision published now, which it names; null when they cannot read the lecture.
   */
  async lessonPages(learningId: string, id: string, after: number): Promise<LearnerLessonPages | null> {
    const args = [...await this.args(), id, learningId] as const
    const where = `${lectureIn} AND ${lectureRead()}`
    const [found, pages] = await this.db.batch([
      this.db.prepare(`SELECT l.published_revision AS revision, json_extract(l.publication, '$.lesson') AS lesson,
        ${narrationColumn('l.id')}, ${solvedAnswers} AS solved ${lectureFrom} WHERE ${where}`).bind(...args),
      this.lessonPagesStatement(where, args, after),
    ])
    const row = found!.results[0] as PagesContext | undefined
    return row ? this.learnerPages(row, pages!.results as LessonPageRow[]) : null
  }

  /** The statement reading a page of the publication's pages of each lecture `l` that `where` selects (bound with `args`) after page position `after`. */
  private lessonPagesStatement(where: string, args: readonly unknown[], after: number) {
    return this.db.prepare(lessonPagesPage(lectureFrom, where, 'publication', `?${args.length + 1}`)).bind(...args, after)
  }

  /**
   * The pages `lessonPagesStatement` read as the learner reads them, with the narration of their steps from the clips the
   * lecture claims and the learner's answers to their question stops (`PagesContext`).
   */
  private async learnerPages({ revision, lesson: header, clips, solved }: PagesContext, rows: LessonPageRow[]): Promise<LearnerLessonPages> {
    const { lesson, nextCursor } = lessonPagesOf(header, rows)
    return {
      revision, pages: learnerLesson(lesson!).pages, narration: await narrationOf({ db: this.db, organization: '' }, await this.speech(), lesson, clips),
      answers: answeredStops(lesson!, solved), nextCursor,
    }
  }

  /**
   * Saves how many steps of the lesson of published lecture revision `revision` (the one learners read now) are on the
   * learner's board: 'saved'; 'changed' when another revision is published; 'invalid' for a step past a question stop
   * their recorded answers have not answered; null when the learner cannot read the lecture. Reaching the last step with
   * every question stop answered completes the lecture at that revision, and a later save at the same revision keeps it
   * completed; a save at a newer revision replaces the position and its completion.
   */
  async savePosition(learningId: string, id: string, revision: number, step: number): Promise<'saved' | 'changed' | 'invalid' | null> {
    const args = [...await this.args(), id, learningId] as const
    const where = `${lectureIn} AND ${lectureRead()}`
    const [found, stepRows] = await this.db.batch([
      this.db.prepare(`SELECT l.published_revision AS revision, ${solvedAnswers} AS solved ${lectureFrom} WHERE ${where}`).bind(...args),
      this.db.prepare(`SELECT json_extract(step.value, '$.ask') AS ask ${lectureFrom} JOIN ${lessonStepsOf('l.id', 'publication')}
        WHERE ${where} ORDER BY page.position, step.key`).bind(...args),
    ])
    const row = found!.results[0] as { revision: number; solved: string } | undefined
    if (!row) return null
    if (row.revision !== revision) return 'changed'
    // The lesson's steps in playing order, read without their pages: what decides how far the learner may be.
    const steps = stepRows!.results as { ask: string | null }[]
    const answered = solvedIn(row.solved)
    if (step > reachableSteps(steps, answered)) return 'invalid'
    const completed = step === steps.length && steps.every(({ ask }) => !ask || answered(ask))
    // The write rechecks the revision, so a lecture published again since the read keeps the position it was checked against.
    const result = await this.db.prepare(`INSERT INTO lecture_progress (user_id, lecture_id, revision, step, completed)
      SELECT ?1, l.id, l.published_revision, ?6, ?7 ${lectureFrom}
      WHERE ${lectureIn} AND l.published_revision = ?5 AND ${lectureRead()}
      ON CONFLICT(user_id, lecture_id) DO UPDATE SET revision = excluded.revision, step = excluded.step,
        completed = excluded.completed OR (lecture_progress.revision = excluded.revision AND lecture_progress.completed)`)
      .bind(...args, revision, step, completed ? 1 : 0).run()
    return result.meta.changes === 1 ? 'saved' : 'changed'
  }

  /**
   * Grades and records the learner's answer to question stop `questionId` of published lecture revision `revision` with
   * the grading engine, as an answer of their lesson attempt at that revision, which the first answer starts; the stop
   * becomes a slot of it when first answered. An answer the learner gave before answers as it was graded then; a new one is
   * recorded, misses included, up to `lessonAnswerLimits.perQuestion` ('limit'). 'changed' when another revision is
   * published, 'invalid' when the lesson asks no such question or the response does not answer it, null when the learner
   * cannot read the lecture, or why the learner's model could not judge a written answer.
   */
  async answer(learningId: string, id: string, revision: number, questionId: string, response: ItemResponse, judge: WrittenAnswerJudge):
    Promise<LessonAnswer | 'changed' | 'invalid' | 'limit' | JudgeRefusal | null> {
    const args = [...await this.args(), id, learningId] as const
    const given = JSON.stringify(response)
    // The item of the question stop the lesson asks as `questionId`, read from its page alone.
    const recorded = () => this.db.prepare(`SELECT l.published_revision AS revision,
      (SELECT json_extract(stop.value, '$.item') FROM learning_lectures sl JOIN ${lessonStopsOf('sl.id', 'publication')}
        WHERE sl.id = l.id AND json_extract(stop.value, '$.kind') = 'question' AND json_extract(stop.value, '$.id') = ?5 LIMIT 1) AS item,
      (SELECT COUNT(*) FROM ${lessonAnswers} AND i.question_id = ?5) AS given,
      (SELECT json_object('correct', x.correct, 'aiFeedback', x.ai_feedback) FROM ${lessonAnswers} AND i.question_id = ?5 AND x.response = ?6) AS earlier
      ${lectureFrom} WHERE ${lectureIn} AND ${lectureRead()}`).bind(...args, questionId, given)
      .first<{ revision: number; item: string | null; given: number; earlier: string | null }>()
    const row = await recorded()
    if (!row) return null
    if (row.revision !== revision) return 'changed'
    if (row.item === null) return 'invalid'
    const question = { item: JSON.parse(row.item) as Item }
    const asRecorded = (earlier: string) => {
      const { correct, aiFeedback } = JSON.parse(earlier) as { correct: number; aiFeedback: string | null }
      return lessonAnswer(question.item, response, { correct: correct === 1, ...aiFeedback !== null && { aiFeedback } })
    }
    if (row.earlier !== null) return asRecorded(row.earlier)
    if (row.given >= lessonAnswerLimits.perQuestion) return 'limit'
    const graded = await gradeResponse(question.item, response, judge)
    if (graded === null) return 'invalid'
    if (typeof graded === 'string') return graded
    // Each write rechecks the revision and the learner's access; the answer also the cap, and an identical answer
    // recorded meanwhile stays as it was.
    const readable = `EXISTS (SELECT 1 ${lectureFrom} WHERE ${lectureIn} AND l.published_revision = ?5 AND ${lectureRead()})`
    const lesson = '(la.user_id, la.lesson_lecture_id, la.lesson_revision) = (?1, ?3, ?5)'
    const now = Date.now()
    const [, , answered] = await this.db.batch([
      this.db.prepare(`INSERT INTO attempts (user_id, id, collection_id, mode, status, position, revision, updated_at, checkpoint,
          lesson_lecture_id, lesson_revision)
        SELECT ?1, ?6, c.id, 'lesson', 'in_progress', 0, 0, ?7, 0, l.id, l.published_revision ${lectureFrom}
        WHERE ${lectureIn} AND l.published_revision = ?5 AND ${lectureRead()}
        ON CONFLICT DO NOTHING`).bind(...args, revision, newId(), now),
      this.db.prepare(`INSERT INTO attempt_items (user_id, attempt_id, position, lecture_id, lecture_revision, question_id)
        SELECT la.user_id, la.id, (SELECT COUNT(*) FROM attempt_items n WHERE (n.user_id, n.attempt_id) = (la.user_id, la.id)),
          la.lesson_lecture_id, la.lesson_revision, ?6
        FROM attempts la WHERE ${lesson} AND ${readable}
        ON CONFLICT DO NOTHING`).bind(...args, revision, questionId),
      this.db.prepare(`INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, ai_feedback, answered_at)
        SELECT i.user_id, i.attempt_id, i.position, ?7, ?8, ?9, ?10
        FROM attempts la JOIN attempt_items i ON (i.user_id, i.attempt_id) = (la.user_id, la.id)
        WHERE ${lesson} AND i.question_id = ?6 AND ${readable}
          AND (SELECT COUNT(*) FROM attempt_answers n WHERE (n.user_id, n.attempt_id, n.position) = (i.user_id, i.attempt_id, i.position)) < ?11
        ON CONFLICT DO NOTHING`)
        .bind(...args, revision, questionId, given, Number(graded.correct), graded.aiFeedback ?? null, now, lessonAnswerLimits.perQuestion),
    ])
    if (answered!.meta.changes === 1) return lessonAnswer(question.item, response, graded)
    const current = await recorded()
    if (current?.revision !== revision) return current && 'changed'
    if (current.earlier !== null) return asRecorded(current.earlier)
    return current.given >= lessonAnswerLimits.perQuestion ? 'limit' : 'changed'
  }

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
