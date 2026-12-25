import {
  dayMs, homeLimits, joinLesson, learnerLesson, learningLimits, lectureFeedbackLimits, lessonAnswer, lessonAnswerLimits, lessonQuestion, lessonReachable, newId, pageLimits, reachableSteps, viewerPage, type Item, type ItemPage,
  type ItemResponse, type LearnerHome, type LearnerLessonPages, type LearningCollection, type LearningMaterial, type LearningOverview, type LectureAttempt, type LectureFeedback,
  type LectureFeedbackInput, type LecturePicture, type LecturePictures, type LectureRead, type LectureSummary, type LessonAnswer, type LessonDocument, type LessonHeader, type LessonPage, type LessonPosition, type MaterialFile, type StudiedLearning, type StudyDay,
} from '@testready/shared'
import { collectionOpen, learnerMay, learningOpens, lectureOpens, moduleOpens, ownWorkPlace } from '../access/conditions'
import { me, ScopedRepository, withMe } from '../access/repository'
import { allowed, inPerson, personMay } from '../access/rule'
import { siteMedia } from '../ai/capabilities'
import { attemptItems, attemptProgress, itemAnswers, kindWhere, learningMistakes, openMistakes, verdictsShown } from '../catalog/attempts'
import { isAlone, learningPlace, placeOf, within, type Within } from '../catalog/courses'
import { referencedSection, sectionRows } from '../catalog/citations'
import { gradeResponse, type JudgeRefusal, type WrittenAnswerJudge } from '../catalog/grading'
import { ownMaterialFields, ownMaterialOf } from '../catalog/materials'
import { practisable, setOpens } from '../catalog/releases'
import { bytePage, bytePageOf, pageOf, type RequestContext } from '../platform/http'
import { lessonPagesOf, lessonPagesPage, lessonStepsOf, lessonStopsOf, onLessonPage, type LessonPageRow } from '../platform/lesson-pages'
import { cursorOf, sortCursorOf, type KeysetCursor, type SortCursor } from '../platform/request'
import { author, ofKind } from './authoring-store'
import { Courses } from './courses'
import { narrationColumn, narrationOf, type NarrationVoice } from './narration-clips'
import { Waiting } from './waiting'

const lectureFrom = ofKind.lecture.from
/** Lecture ?3 of learning ?4, which opens for the session: a learner reaches a lecture only through its learning. */
const lectureRead = `l.organization_id = ?1 AND l.id = ?3 AND l.learning_id = ?4 AND ${lectureOpens('l', 'g')}`
/** The member's progress `lp` on lecture `l` at its published revision; a place in an earlier one no longer counts. */
const progress = `lecture_progress lp WHERE lp.organization_id = ?1 AND lp.member_id = ${me} AND lp.lecture_id = l.id AND lp.revision = l.published_revision`

const learningFields = `g.id, g.collection_id AS collectionId, c.title AS collectionTitle, g.owner_id IS NOT NULL AS owned,
  json_extract(g.publication, '$.title') AS title, json_extract(g.publication, '$.description') AS description`
/** The index is named so that a list kept to some courses begins at them. */
const learningFrom = 'FROM learnings g INDEXED BY learnings_collection JOIN collections c ON c.organization_id = g.organization_id AND c.id = g.collection_id'
const lectureFields = `l.id, l.learning_id AS learningId, l.published_module_id AS moduleId, l.published_revision AS revision,
  json_extract(l.publication, '$.title') AS title, json_extract(l.publication, '$.position') AS position`
/** The syllabus order of published lecture `l`, by the place of its module `shelf`. */
const syllabusOrder = `json_extract(shelf.publication, '$.position'), json_extract(shelf.publication, '$.title') COLLATE NOCASE, shelf.id,
  json_extract(l.publication, '$.position'), json_extract(l.publication, '$.title') COLLATE NOCASE, l.id`
const shelved = 'JOIN learning_modules shelf ON shelf.organization_id = l.organization_id AND shelf.id = l.published_module_id'

/**
 * The member's lesson attempt `la` at lecture `l`'s published revision, with its question stops `i` and their answers `x`:
 * their answers to the lesson's question stops at that revision.
 */
const lessonAnswers = `attempts la JOIN ${attemptItems('la')} JOIN ${itemAnswers()}
  WHERE (la.organization_id, la.member_id, la.lesson_lecture_id, la.lesson_revision) = (?1, ${me}, l.id, l.published_revision) AND ${inPerson}`
/** The member's first correct answer to each question stop of lecture `l` at its published revision, as a JSON array: the stops they answered. */
const solvedAnswers = `(SELECT json_group_array(json_object('questionId', question_id, 'response', json(response), 'aiFeedback', ai_feedback))
  FROM (SELECT i.question_id, x.response, x.ai_feedback, MIN(x.submission_order) FROM ${lessonAnswers} AND x.correct = 1 GROUP BY i.question_id))`
type SolvedAnswer = { questionId: string; response: ItemResponse; aiFeedback: string | null }

/** The learner's answered question stops of `lesson`, by question id, from their recorded correct answers. */
function answeredStops(lesson: LessonDocument, solved: string): LessonPosition['answers'] {
  return Object.fromEntries((JSON.parse(solved) as SolvedAnswer[]).flatMap(({ questionId, response, aiFeedback }) => {
    const question = lessonQuestion(lesson, questionId)
    return question ? [[questionId, lessonAnswer(question.item, response, { correct: true, ...aiFeedback !== null && { aiFeedback } })]] : []
  }))
}

type MaterialRow = Omit<LearningMaterial, 'file' | 'page' | 'start' | 'viewerPage'> & { file: string | null; page: number | null; start: number | null; position: number }
/** A cited section as a learning lists it, with its page or moment, its material's original, and where a viewer shows it. */
function citedMaterial({ file: fileJson, page, start, position, ...section }: MaterialRow): LearningMaterial {
  const file = fileJson ? JSON.parse(fileJson) as MaterialFile : null
  return { ...section, ...(page !== null && { page }), ...(start !== null && { start }), file, viewerPage: viewerPage({ file }, { page: page ?? undefined }, position) }
}

const resumeFields = `l.id AS lectureId, json_extract(l.publication, '$.title') AS lecture, g.id AS learningId, ${learningPlace('g', 'c')} AS learning,
  (SELECT COALESCE(SUM(json_array_length(page.page, '$.steps')), 0) FROM lecture_pages page WHERE ${onLessonPage('page', 'l.id', 'publication')}) AS steps`
type ResumeRow = { lectureId: string; lecture: string; learningId: string; learning: string; steps: number; step: number; completed: number }

/** What a lecture's picture is made of (`LecturePicture`): the page it shows, and the member's step on that page. */
type PictureRow = { lecture: string; position: number; title: string; lesson: string; page: string; solved: string; step: number; page_start: number }
const pictureOrder = 'position, title COLLATE NOCASE, lecture'
const pictureBounds = { count: pageLimits.lecturePictures, bytes: pageLimits.lecturePictureBytes }
/**
 * Reads the pictures of the lectures `l` that `where` selects, a page of them at a time. Only a lecture under way has
 * its pages counted, to find the one the member is on; any other shows its first.
 */
const lecturePictures = (where: string) => {
  const earlier = onLessonPage('earlier', 'at.lecture', 'publication')
  return bytePage(`SELECT at.*, shown.page, shown.bytes AS size,
      at.reached - (SELECT COALESCE(SUM(json_array_length(earlier.page, '$.steps')), 0) FROM lecture_pages earlier WHERE ${earlier} AND earlier.position < shown.position) AS step
    FROM (SELECT ${lectureFields.replace('l.id,', 'l.id AS lecture,')}, json_extract(l.publication, '$.lesson') AS lesson, ${solvedAnswers} AS solved,
        COALESCE((SELECT lp.step FROM ${progress} AND NOT lp.completed), 0) AS reached ${lectureFrom} WHERE ${where}) at
    JOIN lecture_pages shown ON ${onLessonPage('shown', 'at.lecture', 'publication')} AND shown.position = CASE WHEN at.reached = 0
      THEN (SELECT MIN(earlier.position) FROM lecture_pages earlier WHERE ${earlier})
      ELSE (SELECT MIN(counted.position) FROM (SELECT earlier.position, SUM(json_array_length(earlier.page, '$.steps')) OVER (ORDER BY earlier.position) AS steps
        FROM lecture_pages earlier WHERE ${earlier}) counted WHERE counted.steps >= at.reached) END
    ORDER BY ${pictureOrder}`, pictureOrder, pictureBounds)
}
function pictureOf({ lecture, lesson: header, page, solved, step }: PictureRow): LecturePicture {
  const lesson = joinLesson(JSON.parse(header) as LessonHeader, [JSON.parse(page) as LessonPage])
  const answers = answeredStops(lesson, solved)
  return { lecture, lesson: learnerLesson(lesson), position: { step: step > 0 ? step : lessonReachable(lesson, question => question in answers), answers } }
}

/** The order of a member's learnings: by collection, staff learnings before their own, then title. */
const learningOrder = ['c.title COLLATE NOCASE', 'c.id', 'g.owner_id IS NOT NULL', "json_extract(g.publication, '$.title') COLLATE NOCASE", 'g.id']
/** Attempt `a` is of practice, not of a lesson's own questions, which count with their lecture. */
const practised = kindWhere('a', rules => rules.answers !== 'all_kept')
type LearningRow = Omit<StudiedLearning, 'owned'> & { owned: number }
/**
 * What a lesson's pages are read with: the published revision, its header (JSON), the clips its lecture claims and the
 * member's `solvedAnswers`.
 */
type PagesContext = { revision: number; lesson: string; clips: string; solved: string }
/** Why feedback was not kept: the lecture was published again since the learner read it, or the place is not in it. */
type FeedbackRefusal = 'changed' | 'invalid' | 'limit'

/** Learnings as the people who study them see them, with where each person is. */
export class Study extends ScopedRepository {
  /** The organization's speech provider, which a lecture's prepared narration is read with. */
  private readonly speech: () => Promise<NarrationVoice | undefined>

  constructor(c: RequestContext) {
    super(c.get('scope'))
    this.speech = async () => (await siteMedia(c)).speech
  }

  /** What a member's home opens with: where to go on, what waits, their week up to the day that began at `today`, and their courses. */
  async home(today: number): Promise<LearnerHome> {
    const [last, waiting, week, courses] = await Promise.all([this.lastLecture(), new Waiting(this.scope).all(), this.week(today), new Courses(this.scope).home()])
    // Someone who has not begun starts at the first of their courses that has a lecture.
    const next = last && !last.completed ? last : await this.nextLecture(last ? { learning: last.learningId } : { lecture: [...courses.given, ...courses.courses].find(course => course.cover)?.cover })
    return { resume: next && await this.resume(next), waiting, week, ...courses }
  }

  private async resume({ lectureId, lecture, learningId, learning, steps, step }: ResumeRow): Promise<NonNullable<LearnerHome['resume']>> {
    const picture = await this.prepare(`${withMe} ${lecturePictures(lectureRead)}`, lectureId, learningId).first<PictureRow>()
    return { learning: placeOf(learning), lecture: { id: lectureId, title: lecture }, step, steps, picture: picture && pictureOf(picture) }
  }

  /**
   * The member's last days, the last of them beginning at `today`. It begins at the attempts they worked on since, so it
   * reads what they did and not their whole history.
   */
  private async week(today: number): Promise<StudyDay[]> {
    const since = today - (homeLimits.days - 1) * dayMs
    const day = (time: string) => `MIN(CAST((${time} - ?3) / ${dayMs} AS INTEGER), ${homeLimits.days - 1})`
    const [lectures, answers] = await this.db.batch([
      this.prepare(`${withMe} SELECT ${day('lp.updated_at')} AS day, COUNT(*) AS lectures FROM lecture_progress lp
        WHERE lp.organization_id = ?1 AND lp.member_id = ${me} AND lp.updated_at >= ?3 AND lp.step > 0 GROUP BY day`, since),
      this.prepare(`${withMe} SELECT ${day('x.answered_at')} AS day, COUNT(*) AS answers, SUM(x.correct) AS correct
        FROM attempts a JOIN attempt_answers x ON (x.organization_id, x.member_id, x.attempt_id) = (a.organization_id, a.member_id, a.id)
        WHERE a.organization_id = ?1 AND a.member_id = ${me} AND a.updated_at >= ?3 AND x.answered_at >= ?3 AND ${practised} AND ${verdictsShown('a')} GROUP BY day`, since),
    ])
    const days = Array.from({ length: homeLimits.days }, (): StudyDay => ({ lectures: 0, answers: 0, correct: 0 }))
    for (const { day: index, ...done } of [...lectures!.results, ...answers!.results] as (Partial<StudyDay> & { day: number })[]) Object.assign(days[index]!, done)
    return days
  }

  /** The pictures of those of `lectures` that open for the member, as many as one answer holds. */
  async pictures(lectures: string[]): Promise<LecturePictures> {
    const { results } = await this.prepare(`${withMe} ${lecturePictures(`l.organization_id = ?1 AND l.id IN (SELECT value FROM json_each(?3)) AND ${lectureOpens('l', 'g')}`)}`, JSON.stringify(lectures)).all<PictureRow>()
    const { page, last } = bytePageOf(results, pictureBounds)
    const read = new Set(page.map(row => row.lecture))
    return { items: page.map(pictureOf), rest: last ? lectures.filter(id => !read.has(id)) : [] }
  }

  /** The lecture the member was last in, at their step; null before they start one. */
  private lastLecture() {
    return this.prepare(`${withMe} SELECT ${resumeFields}, lp.step, lp.completed FROM lecture_progress lp JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = lp.lecture_id
        JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id JOIN collections c ON c.organization_id = ?1 AND c.id = g.collection_id
      WHERE lp.organization_id = ?1 AND lp.member_id = ${me} AND lp.revision = l.published_revision AND ${lectureOpens('l', 'g')} ORDER BY lp.updated_at DESC LIMIT 1`).first<ResumeRow>()
  }

  /** Lecture `lecture`, or the first of learning `learning` that the member has not finished; null when there is none. */
  private async nextLecture(from: { learning: string } | { lecture: string | null | undefined }): Promise<ResumeRow | null> {
    const place = 'learning' in from ? from.learning : from.lecture
    if (!place) return null
    const next = await this.prepare(`${withMe} SELECT ${resumeFields}, COALESCE((SELECT lp.step FROM ${progress}), 0) AS step, 0 AS completed ${lectureFrom} JOIN collections c ON c.organization_id = ?1 AND c.id = g.collection_id ${shelved}
      WHERE l.organization_id = ?1 AND ${'learning' in from ? 'l.learning_id' : 'l.id'} = ?3 AND ${lectureOpens('l', 'g')} AND NOT EXISTS (SELECT 1 FROM ${progress} AND lp.completed) ORDER BY ${syllabusOrder} LIMIT 1`, place).first<ResumeRow>()
    return next
  }

  /** A page of the learnings within `filter` that open for the member, with how many lectures each has for them and how many they finished. */
  async learnings(cursor: SortCursor | null, filter: Within = {}): Promise<ItemPage<StudiedLearning>> {
    const after = cursor ?? []
    const only = within(filter, 'g.collection_id', "json_extract(g.publication, '$.title')", 3 + after.length)
    const counted = (more: string) => `(SELECT COUNT(*) FROM learning_lectures l INDEXED BY learning_lectures_learning WHERE l.organization_id = ?1 AND l.learning_id = g.id AND ${lectureOpens('l', 'g')}${more})`
    const { results } = await this.prepare(`${withMe} SELECT ${learningFields}, ${counted('')} AS lectures, ${counted(` AND EXISTS (SELECT 1 FROM ${progress} AND lp.completed)`)} AS completed
      ${learningFrom} WHERE g.organization_id = ?1 AND ${learningOpens('g')} AND ${cursor ? `(${learningOrder.join(', ')}) > (?3, ?4, ?5, ?6, ?7)` : '1'} AND ${only.sql}
      ORDER BY ${learningOrder.join(', ')} LIMIT ${pageLimits.learnings + 1}`, ...after, ...only.args).all<LearningRow>()
    const { page, last } = pageOf(results, pageLimits.learnings)
    return {
      items: page.map(row => ({ ...row, owned: row.owned === 1 })),
      nextCursor: last ? sortCursorOf(last.collectionTitle, last.collectionId, last.owned, last.title, last.id) : null,
    }
  }

  /** A page of the collections the member can make a learning of their own from, by title. */
  async places(cursor: SortCursor | null): Promise<ItemPage<LearningCollection>> {
    const { results } = await this.prepare(`${withMe} SELECT c.id, c.title FROM collections c WHERE c.organization_id = ?1 AND ${allowed('personal.manage', me)}
      AND ${personMay('learning.create', 'c.id')} AND ${collectionOpen('c.id')} AND ${cursor ? '(c.title COLLATE NOCASE, c.id) > (?3, ?4)' : '1'}
      ORDER BY c.title COLLATE NOCASE, c.id LIMIT ${pageLimits.learningCollections + 1}`, ...cursor ?? []).all<LearningCollection>()
    const { page, last } = pageOf(results, pageLimits.learningCollections)
    return { items: page, nextCursor: last ? sortCursorOf(last.title, last.id) : null }
  }

  /** A learning as its own page opens: its syllabus with where the member is in it, and what they keep in it. */
  async overview(id: string): Promise<LearningOverview | null> {
    const reads = `g.organization_id = ?1 AND g.id = ?3 AND ${learningOpens('g')}`
    const modules = (shown: string) => this.prepare(`SELECT m.id, m.learning_id AS learningId, json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.position') AS position,
        json_extract(m.publication, '$.description') AS description, m.published_revision AS revision
      ${ofKind.module.from} WHERE ${reads} AND m.published_revision IS NOT NULL AND ${shown} ORDER BY position, title COLLATE NOCASE, m.id`, id)
    /** Module `m` shows its titles to someone who cannot open it. */
    const discovered = (m: string) => `(g.owner_id IS NULL AND NOT ${moduleOpens(m, 'g')} AND ${allowed('content.discover', `${m}.id`)})`
    const [details, open, closed, lectures, closedLectures, upcoming, sections, boards, materials, attempts, missed] = await this.db.batch([
      this.prepare(`SELECT ${learningFields}, ${isAlone('g')} AS alone, g.published_revision AS revision, c.access_note AS accessNote, ${author('edit')} AS edits, ${ownWorkPlace('g.id')} AS keeps,
          ${learnerMay('learning.explain', 'g.id', 'g')} AS asks
        ${learningFrom} WHERE ${reads}`, id),
      modules(moduleOpens('m', 'g')), modules(discovered('m')),
      this.prepare(`${withMe} SELECT ${lectureFields}, EXISTS (SELECT 1 FROM ${progress} AND lp.completed) AS completed, EXISTS (SELECT 1 FROM ${progress} AND lp.step > 0) AS started
        ${lectureFrom} WHERE ${reads} AND ${lectureOpens('l', 'g')} ORDER BY position, title COLLATE NOCASE, l.id`, id),
      this.prepare(`SELECT ${lectureFields} ${lectureFrom} ${shelved} WHERE ${reads} AND shelf.published_revision IS NOT NULL AND l.published_revision IS NOT NULL AND g.owner_id IS NULL AND ${allowed('content.discover', 'l.id')} AND NOT ${lectureOpens('l', 'g')}
        ORDER BY position, title COLLATE NOCASE, l.id`, id),
      this.prepare(`SELECT l.id, l.learning_id AS learningId, l.module_id AS moduleId, l.revision, json_extract(l.draft, '$.title') AS title, json_extract(l.draft, '$.position') AS position
        ${lectureFrom} JOIN learning_modules m ON m.organization_id = ?1 AND m.id = l.module_id WHERE ${reads} AND g.owner_id IS NULL AND l.published_revision IS NULL
          AND json_extract(l.draft, '$.announced') = 1 AND m.published_revision IS NOT NULL AND (${moduleOpens('m', 'g')} OR ${discovered('m')}) ORDER BY position, title COLLATE NOCASE, l.id`, id),
      this.prepare(`SELECT section.id, m.id AS materialId, m.published_revision AS revision, json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
          json_extract(m.publication, '$.sourceUrl') AS sourceUrl, section.locator, section.page, section.start, json_extract(m.publication, '$.file') AS file, section.position
        FROM learnings g JOIN json_each(g.publication, '$.references') ref JOIN materials m ON m.organization_id = ?1 AND m.collection_id = g.collection_id JOIN ${sectionRows} ON ${referencedSection('ref')}
        WHERE ${reads} AND ${allowed('learning.view', 'm.id')} ORDER BY ref.key`, id),
      this.prepare(`${withMe} SELECT b.id, b.title, b.goal, b.details_revision AS detailsRevision FROM boards b JOIN learnings g ON g.organization_id = ?1 AND g.id = b.learning_id
        WHERE ${reads} AND b.organization_id = ?1 AND b.member_id = ${me} AND b.lecture_id IS NULL AND ${allowed('board.view', 'b.id')} ORDER BY b.id DESC`, id),
      this.prepare(`SELECT ${ownMaterialFields} FROM materials m JOIN learnings g ON g.organization_id = ?1 AND g.id = m.learning_id
        WHERE ${reads} AND m.organization_id = ?1 AND m.publication IS NOT NULL AND ${allowed('personal.view', 'm.id')} ORDER BY title COLLATE NOCASE, m.id`, id),
      this.prepare(`${withMe} SELECT a.id, a.checkpoint_lecture_id AS lectureId, a.updated_at AS updatedAt, ${attemptProgress('a')}
        FROM attempts a JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = a.checkpoint_lecture_id JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
        WHERE ${reads} AND a.organization_id = ?1 AND a.member_id = ${me} AND ${inPerson} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?4`, id, learningLimits.checkpointAttempts),
      this.prepare(`${withMe}, ${openMistakes}, ${learningMistakes(`g.id = ?3 AND ${lectureOpens('l', 'g')}`, (set, collection) => setOpens(set, collection))} SELECT COUNT(*) AS count FROM learning_mistakes WHERE ${inPerson}`, id),
    ])
    const found = details!.results[0] as (Omit<StudiedLearning, 'owned' | 'lectures' | 'completed'> & { owned: number; alone: number; revision: number; accessNote: string; edits: number; keeps: number; asks: number }) | undefined
    if (!found) return null
    const { accessNote, edits, keeps, asks, owned, alone, ...row } = found
    const locked = { modules: closed!.results as LearningOverview['modules'], lectures: closedLectures!.results as LectureSummary[] }
    return {
      ...row, owned: owned === 1, alone: alone === 1, can: { edit: edits === 1, keepWork: keeps === 1, ask: asks === 1 }, modules: open!.results as LearningOverview['modules'],
      lectures: (lectures!.results as (LectureSummary & { completed: number; started: number })[]).map(lecture => ({ ...lecture, completed: lecture.completed === 1, started: lecture.started === 1 })),
      locked: locked.modules.length || locked.lectures.length ? { note: accessNote, ...locked } : null, upcoming: upcoming!.results as LectureSummary[],
      sections: (sections!.results as MaterialRow[]).map(citedMaterial), boards: boards!.results as LearningOverview['boards'],
      materials: (materials!.results as { id: string; title: string; file: string | null }[]).map(ownMaterialOf), attempts: attempts!.results as LectureAttempt[],
      mistakes: (missed!.results[0] as { count: number }).count,
    }
  }

  /**
   * A published lecture with its lesson's header and first page of pages, the member's board on it, and the step they left
   * its lesson at, at that revision; null when it does not open for them.
   */
  async lecture(learningId: string, id: string): Promise<LectureRead | null> {
    const checkpoint = `(SELECT json_object('setId', d.id, 'version', r.version, 'title', r.title) FROM practice_sets d JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id
      WHERE d.organization_id = ?1 AND d.id = l.checkpoint_set_id AND r.version = json_extract(l.publication, '$.practice.version')
        AND ${practisable('d.id')} AND ${allowed('practice.submit', 'd.id')})`
    const [found, pages] = await this.db.batch([
      this.prepare(`${withMe} SELECT ${lectureFields}, json_extract(l.publication, '$.objectives') AS objectives, json_extract(l.publication, '$.lesson') AS lesson, ${checkpoint} AS practice,
          (SELECT lp.step FROM ${progress}) AS step, (SELECT id FROM boards WHERE organization_id = ?1 AND member_id = ${me} AND lecture_id = l.id) AS board,
          ${narrationColumn('l.id')}, ${solvedAnswers} AS solved ${lectureFrom} WHERE ${lectureRead}`, id, learningId),
      this.pages(learningId, id, -1),
    ])
    const row = found!.results[0] as (LectureSummary & PagesContext & { objectives: string; practice: string | null; step: number | null; board: string | null }) | undefined
    if (!row) return null
    const { lesson: header, practice, step, board, clips, solved, ...lecture } = row
    return {
      lecture: { ...lecture, lesson: JSON.parse(header) as LessonHeader, practice: practice && JSON.parse(practice) }, step, board,
      lesson: await this.readable({ revision: lecture.revision, lesson: header, clips, solved }, pages!.results as LessonPageRow[]),
    }
  }

  /** The page of the lesson's pages of the published lecture after page position `after`, at the revision published now, which it names. */
  async lessonPages(learningId: string, id: string, after: number): Promise<LearnerLessonPages | null> {
    const [found, pages] = await this.db.batch([
      this.prepare(`${withMe} SELECT l.published_revision AS revision, json_extract(l.publication, '$.lesson') AS lesson, ${narrationColumn('l.id')}, ${solvedAnswers} AS solved
        ${lectureFrom} WHERE ${lectureRead}`, id, learningId),
      this.pages(learningId, id, after),
    ])
    const row = found!.results[0] as PagesContext | undefined
    return row ? this.readable(row, pages!.results as LessonPageRow[]) : null
  }

  private pages(learningId: string, id: string, after: number) {
    return this.prepare(lessonPagesPage(lectureFrom, lectureRead, 'publication', '?5'), id, learningId, after)
  }

  /** The pages read, as the learner reads them, with the narration of their steps and the learner's answers to their question stops. */
  private async readable({ revision, lesson: header, clips, solved }: PagesContext, rows: LessonPageRow[]): Promise<LearnerLessonPages> {
    const { lesson, nextCursor } = lessonPagesOf(header, rows)
    return { revision, pages: learnerLesson(lesson!).pages, narration: await narrationOf(this.scope, await this.speech(), lesson, clips), answers: answeredStops(lesson!, solved), nextCursor }
  }

  /**
   * Saves how many steps of the lesson of published lecture revision `revision` (the one learners read now) are on the
   * member's board: 'saved'; 'changed' when another revision is published; 'invalid' for a step past a question stop
   * their recorded answers have not answered; null when the lecture does not open for them. Reaching the last step with
   * every question stop answered completes the lecture at that revision, and a later save at the same revision keeps it
   * completed; a save at a newer revision replaces the place and its completion.
   */
  async savePlace(learningId: string, id: string, revision: number, step: number): Promise<'saved' | 'changed' | 'invalid' | null> {
    const [found, stepRows] = await this.db.batch([
      this.prepare(`${withMe} SELECT l.published_revision AS revision, ${solvedAnswers} AS solved ${lectureFrom} WHERE ${lectureRead}`, id, learningId),
      this.prepare(`SELECT json_extract(step.value, '$.ask') AS ask ${lectureFrom} JOIN ${lessonStepsOf('l.id', 'publication')} WHERE ${lectureRead} ORDER BY page.position, step.key`, id, learningId),
    ])
    const row = found!.results[0] as { revision: number; solved: string } | undefined
    if (!row) return null
    if (row.revision !== revision) return 'changed'
    // The lesson's steps in playing order, read without their pages: what decides how far the learner may be.
    const steps = stepRows!.results as { ask: string | null }[]
    const solved = new Set((JSON.parse(row.solved) as SolvedAnswer[]).map(answer => answer.questionId))
    const answered = (question: string) => solved.has(question)
    if (step > reachableSteps(steps, answered)) return 'invalid'
    const completed = step === steps.length && steps.every(({ ask }) => !ask || answered(ask))
    // The write rechecks the revision, so a lecture published again since the read keeps the place it was checked against.
    const saved = await this.prepare(`${withMe} INSERT INTO lecture_progress (organization_id, member_id, lecture_id, revision, step, completed, updated_at)
      SELECT ?1, ${me}, l.id, l.published_revision, ?6, ?7, ?8 ${lectureFrom} WHERE ${lectureRead} AND l.published_revision = ?5
      ON CONFLICT (organization_id, member_id, lecture_id) DO UPDATE SET revision = excluded.revision, step = excluded.step, updated_at = excluded.updated_at,
        completed = excluded.completed OR (lecture_progress.revision = excluded.revision AND lecture_progress.completed) RETURNING step`,
    id, learningId, revision, step, completed ? 1 : 0, Date.now()).first()
    return saved ? 'saved' : 'changed'
  }

  /** The item of question stop `questionId` of the published lesson with its key, for the Worker's own use; null when there is none that opens. */
  async stop(learningId: string, id: string, questionId: string): Promise<Item | null> {
    const item = await this.prepare(`${withMe} SELECT (SELECT json_extract(stop.value, '$.item') FROM (SELECT l.id AS lecture) sl JOIN ${lessonStopsOf('sl.lecture', 'publication')}
        WHERE json_extract(stop.value, '$.kind') = 'question' AND json_extract(stop.value, '$.id') = ?5 LIMIT 1) AS item
      ${lectureFrom} WHERE ${lectureRead}`, id, learningId, questionId).first<string | null>('item')
    return item === null ? null : JSON.parse(item) as Item
  }

  /**
   * Grades and records the member's answer to question stop `questionId` of published lecture revision `revision` with
   * the grading engine, as an answer of their lesson attempt at that revision, which the first answer starts; the stop
   * becomes a slot of it when first answered. An answer they gave before answers as it was graded then; a new one is
   * recorded, misses included, up to `lessonAnswerLimits.perQuestion` ('limit'). 'changed' when another revision is
   * published, 'invalid' when the lesson asks no such question or the response does not answer it, null when the lecture
   * does not open for them, or why their model could not judge a written answer.
   */
  async answer(learningId: string, id: string, revision: number, questionId: string, response: ItemResponse, judge: WrittenAnswerJudge):
    Promise<LessonAnswer | 'changed' | 'invalid' | 'limit' | JudgeRefusal | null> {
    const given = JSON.stringify(response)
    // The item of the question stop the lesson asks as `questionId`, read from its page alone.
    const recorded = () => this.prepare(`${withMe} SELECT l.published_revision AS revision,
        (SELECT json_extract(stop.value, '$.item') FROM (SELECT l.id AS lecture) sl JOIN ${lessonStopsOf('sl.lecture', 'publication')}
          WHERE json_extract(stop.value, '$.kind') = 'question' AND json_extract(stop.value, '$.id') = ?5 LIMIT 1) AS item,
        (SELECT COUNT(*) FROM ${lessonAnswers} AND i.question_id = ?5) AS given,
        (SELECT json_object('correct', x.correct, 'aiFeedback', x.ai_feedback) FROM ${lessonAnswers} AND i.question_id = ?5 AND x.response = ?6) AS earlier
      ${lectureFrom} WHERE ${lectureRead}`, id, learningId, questionId, given).first<{ revision: number; item: string | null; given: number; earlier: string | null }>()
    const row = await recorded()
    if (!row) return null
    if (row.revision !== revision) return 'changed'
    if (row.item === null) return 'invalid'
    const item = JSON.parse(row.item) as Item
    const asRecorded = (earlier: string) => {
      const { correct, aiFeedback } = JSON.parse(earlier) as { correct: number; aiFeedback: string | null }
      return lessonAnswer(item, response, { correct: correct === 1, ...aiFeedback !== null && { aiFeedback } })
    }
    if (row.earlier !== null) return asRecorded(row.earlier)
    if (row.given >= lessonAnswerLimits.perQuestion) return 'limit'
    const graded = await gradeResponse(item, response, judge)
    if (graded === null) return 'invalid'
    if (typeof graded === 'string') return graded
    // Each write rechecks the revision and that the lecture opens; the answer also the cap, and an identical answer
    // recorded meanwhile stays as it was.
    const readable = `EXISTS (SELECT 1 ${lectureFrom} WHERE ${lectureRead} AND l.published_revision = ?5)`
    const lesson = `(la.organization_id, la.member_id, la.lesson_lecture_id, la.lesson_revision) = (?1, ${me}, ?3, ?5)`
    const now = Date.now()
    const [, , answered] = await this.db.batch([
      this.prepare(`${withMe} INSERT INTO attempts (organization_id, member_id, id, collection_id, kind, title, status, position, revision, updated_at, lesson_lecture_id, lesson_revision)
        SELECT ?1, ${me}, ?6, g.collection_id, 'lesson', json_extract(l.publication, '$.title'), 'in_progress', 0, 0, ?7, l.id, l.published_revision ${lectureFrom} WHERE ${lectureRead} AND l.published_revision = ?5
        ON CONFLICT DO NOTHING`, id, learningId, revision, newId(), now),
      this.prepare(`${withMe} INSERT INTO attempt_items (organization_id, member_id, attempt_id, position, lecture_id, lecture_revision, question_id)
        SELECT ?1, la.member_id, la.id, (SELECT COUNT(*) FROM attempt_items n WHERE (n.organization_id, n.member_id, n.attempt_id) = (?1, la.member_id, la.id)), la.lesson_lecture_id, la.lesson_revision, ?6
        FROM attempts la WHERE ${lesson} AND ${readable} ON CONFLICT DO NOTHING`, id, learningId, revision, questionId),
      this.prepare(`${withMe} INSERT INTO attempt_answers (organization_id, member_id, attempt_id, position, response, correct, ai_feedback, answered_at)
        SELECT ?1, i.member_id, i.attempt_id, i.position, ?7, ?8, ?9, ?10 FROM attempts la JOIN attempt_items i ON (i.organization_id, i.member_id, i.attempt_id) = (?1, la.member_id, la.id)
        WHERE ${lesson} AND i.question_id = ?6 AND ${readable}
          AND (SELECT COUNT(*) FROM attempt_answers n WHERE (n.organization_id, n.member_id, n.attempt_id, n.position) = (?1, i.member_id, i.attempt_id, i.position)) < ?11
        ON CONFLICT DO NOTHING RETURNING position`, id, learningId, revision, questionId, given, Number(graded.correct), graded.aiFeedback ?? null, now, lessonAnswerLimits.perQuestion),
    ])
    if (answered!.results.length) return lessonAnswer(item, response, graded)
    const current = await recorded()
    if (current?.revision !== revision) return current && 'changed'
    if (current.earlier !== null) return asRecorded(current.earlier)
    return current.given >= lessonAnswerLimits.perQuestion ? 'limit' : 'changed'
  }

  /**
   * Keeps feedback `id` (the browser's, one per draft, so a retry is recognised) on a lecture of a staff learning, at the
   * published revision the member read and a place in its lesson: page `page` (from 1) and at most the steps that page
   * has. A member sends at most `lectureFeedbackLimits.perDay` in a UTC day. Null when the lecture does not open for them.
   */
  async sendFeedback(learningId: string, lectureId: string, id: string, { kind, message, revision, page, step }: LectureFeedbackInput): Promise<'sent' | FeedbackRefusal | null> {
    // ?3 the lecture, ?4 its learning, ?5 the start of the UTC day, ?6 the feedback, ?7 the revision, ?8 the page and ?9 the step.
    const now = Date.now()
    const args = [lectureId, learningId, Math.floor(now / dayMs) * dayMs, id, revision, page, step] as const
    const reached = `${lectureRead} AND g.owner_id IS NULL`
    const placed = `EXISTS (SELECT 1 FROM lecture_pages page WHERE ${onLessonPage('page', 'l.id', 'publication')} AND page.position = ?8 - 1 AND ?9 <= json_array_length(page.page, '$.steps'))`
    const sentToday = `(SELECT COUNT(*) FROM lecture_feedback sent WHERE sent.organization_id = ?1 AND sent.member_id = ${me} AND sent.created_at >= ?5)`
    const kept = await this.prepare(`${withMe} INSERT INTO lecture_feedback (organization_id, id, member_id, lecture_id, revision, page, step, kind, message, created_at)
      SELECT ?1, ?6, ${me}, l.id, ?7, ?8, ?9, ?10, ?11, ?12 ${lectureFrom} WHERE ${reached} AND l.published_revision = ?7 AND ${placed} AND ${sentToday} < ?13
      ON CONFLICT DO NOTHING RETURNING id`, ...args, kind, message, now, lectureFeedbackLimits.perDay).first()
    if (kept) return 'sent'
    const found = await this.prepare(`${withMe} SELECT l.published_revision AS published, ${placed} AS placed, ${sentToday} AS sent,
        EXISTS (SELECT 1 FROM lecture_feedback kept WHERE kept.organization_id = ?1 AND kept.id = ?6 AND kept.member_id = ${me}) AS kept, ?7 AS revision
      ${lectureFrom} WHERE ${reached}`, ...args).first<{ published: number; placed: number; sent: number; kept: number }>()
    if (!found) return null
    if (found.kept) return 'sent'
    if (found.published !== revision) return 'changed'
    if (!found.placed) return 'invalid'
    return found.sent >= lectureFeedbackLimits.perDay ? 'limit' : 'changed'
  }

  /** A page of the feedback learners sent on lectures of staff learnings, newest first, for staff who read reports: without who sent it. */
  async feedback(cursor: KeysetCursor | null): Promise<ItemPage<LectureFeedback>> {
    const { results } = await this.prepare(`SELECT f.id, f.kind, f.message, f.revision, f.page, f.step, f.created_at AS createdAt,
        json_object('id', g.id, 'title', COALESCE(json_extract(g.publication, '$.title'), json_extract(g.draft, '$.title'))) AS learning,
        json_object('id', l.id, 'title', COALESCE(json_extract(l.publication, '$.title'), json_extract(l.draft, '$.title'))) AS lecture
      FROM lecture_feedback f JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = f.lecture_id JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
      WHERE f.organization_id = ?1 AND ${allowed('reports.read', '?1')} AND ${cursor ? '(f.created_at, f.id) < (?3, ?4)' : '1'}
      ORDER BY f.created_at DESC, f.id DESC LIMIT ${pageLimits.lectureFeedback + 1}`, ...cursor ? [cursor.time, cursor.id] : [])
      .all<Omit<LectureFeedback, 'learning' | 'lecture'> & { learning: string; lecture: string }>()
    const { page, last } = pageOf(results, pageLimits.lectureFeedback)
    return { items: page.map(row => ({ ...row, learning: JSON.parse(row.learning), lecture: JSON.parse(row.lecture) })), nextCursor: last ? cursorOf(last.createdAt, last.id) : null }
  }
}
