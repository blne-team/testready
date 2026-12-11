import type {
  CanvasItem, CatalogVersion, LearningCanvas, LearningHome, LearningLecture, LearningMaterial, LearningOverview, LearningSummary,
  LectureAttempt, LectureDeck, LectureInput, LectureQuiz, LectureRecording, MaterialReference, QuizResult,
} from '@testready/shared'
import { learningLimits, slideText } from '@testready/shared'
import type { AiMedia } from '../ai/capabilities'
import { attemptProgress, questionFields, questionFromRow, type QuestionRow } from '../catalog/repository'
import { collectionAccess, collectionStaffAccess, contentAccess, learningAccess, liveAccount, previewItem, type ContentReach } from '../platform/access-sql'
import { learningFrom, lectureFrom, readableLearning, visibleLecture, visibleModule } from '../platform/learning-visibility'
import type { RequestContext } from '../platform/http'
import { AccountRepository } from '../platform/request'
import { narrationColumns, narrationOf, type NarrationColumns } from './narration-clips'

/**
 * An own learning's owner (the `actor` of `liveAccount`) may still use it as an author: its collection is live and its
 * audience still includes them, so losing access to a collection also ends access to its content through the editor.
 */
export const ownerAuthor = (g = 'g') => `${g}.owner_id = actor.id AND EXISTS (SELECT 1 FROM collections owned
  WHERE owned.id = ${g}.collection_id AND owned.archived_at IS NULL AND ${collectionAccess('actor.id', 'owned')})`

/** Who may open a learning's editor: staff with content rights on its collection, or the account that owns it. */
export const learningEditor = (g = 'g') => `((${g}.owner_id IS NULL AND ${collectionStaffAccess('content.write', `${g}.collection_id`)})
  OR (${ownerAuthor(g)} AND ${learningAccess('learning.create')}))`

type LearnerOperation = 'learning.read' | 'ai.learning_explain' | 'learning.boards'
/** The tutor reaches a collection's content through its audience alone; reading and boards also reach its preview. */
const reachOf = (operation: LearnerOperation): ContentReach => operation === 'ai.learning_explain' ? 'audience' : 'preview'
const learningRead = (operation: 'learning.read' | 'ai.learning_explain' = 'learning.read', reach = reachOf(operation)) =>
  `${readableLearning('g', 'c', '?1', reach)} AND ${liveAccount('?1', learningAccess(operation), '?2')}`
const learningFields = `g.id, g.collection_id AS collectionId, c.title AS collectionTitle, g.owner_id IS NOT NULL AS owned,
  json_extract(g.publication, '$.title') AS title, json_extract(g.publication, '$.description') AS description`
const lectureFields = `l.id, l.learning_id AS learningId, l.published_module_id AS moduleId, l.published_revision AS revision,
  json_extract(l.publication, '$.title') AS title, json_extract(l.publication, '$.position') AS position,
  EXISTS (SELECT 1 FROM lecture_progress lp WHERE lp.lecture_id = l.id AND lp.user_id = ?1
    AND lp.revision = l.published_revision AND lp.completed = 1) AS completed`
/**
 * Lecture `l` of learning `g` in collection `c` is published where the learner ?1, signed in with session ?2, can use it
 * for `operation`: through the collection's audience, or its preview unless the tutor uses it.
 */
export const lectureRead = (operation: LearnerOperation = 'learning.read', reach = reachOf(operation)) =>
  `${visibleLecture()} AND ${readableLearning('g', 'c', '?1', reach)} AND ${liveAccount('?1', learningAccess(operation), '?2')}`
/** The learner ?1 practises with release `r` of collection `c`: through the audience, or its set is a preview item. */
const practiceRead = contentAccess('?1', 'c', previewItem('c', 'practice_set', 'r.slug'))
/**
 * The release `r` of the practice set lecture `l`'s published checkpoint uses, in the lecture's collection `c`: the one it
 * was published with, when the learner may practise with it; otherwise the lecture has no checkpoint for them.
 */
const lecturePracticeRelease = `r.collection_id = c.id
  AND (r.slug, r.version) = (json_extract(l.publication, '$.practice.slug'), json_extract(l.publication, '$.practice.version'))
  AND ${practiceRead}`

const materialFields = `json_extract(section.value, '$.id') AS id, m.id AS materialId, m.published_revision AS revision,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition, json_extract(m.publication, '$.sourceUrl') AS sourceUrl,
  json_extract(section.value, '$.locator') AS locator, json_extract(section.value, '$.text') AS text, json_extract(section.value, '$.page') AS page,
  json_extract(m.publication, '$.document') AS document`
type MaterialRow = Omit<LearningMaterial, 'document' | 'page'> & { document: string | null; page: number | null }
/** A cited section as a learner reads it, with its page and its material's document when it has them. */
const learningMaterial = ({ document, page, ...section }: MaterialRow): LearningMaterial =>
  ({ ...section, ...(page !== null && { page }), document: document ? JSON.parse(document) as LearningMaterial['document'] : null })
/** The cited sections of `publication`, as materials `m` in collections `source` and their `section`s. */
const referenceJoins = (publication: string, start: 'JOIN' | 'FROM' = 'JOIN') => `${start} json_each(${publication}, '$.references') ref
  JOIN study_materials m ON m.id = json_extract(ref.value, '$.materialId')
    AND m.published_revision = json_extract(ref.value, '$.revision')
  JOIN collections source ON source.id = m.collection_id
  JOIN json_each(m.publication, '$.sections') section ON json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')`
/**
 * The cited material `m` in collection `source` is one the learner ?1 can read: through the audience, or as a preview item
 * unless `reach` is the audience alone. A section the learner cannot read is an unavailable source.
 */
const sourceReadable = (reach: ContentReach = 'preview') => `source.archived_at IS NULL AND ${reach === 'preview'
  ? contentAccess('?1', 'source', previewItem('source', 'material', 'm.id')) : collectionAccess('?1', 'source')}`
const sourceRead = sourceReadable()
/** The sections `publication` cites that the tutor may teach from: those in collections whose audience includes the learner. */
const readableReferences = (publication: string) => `(SELECT json_group_array(json(ref.value) ORDER BY ref.key)
  ${referenceJoins(publication, 'FROM')} WHERE ${sourceReadable('audience')})`

/**
 * Every piece of tutor evidence in the JSON array `evidence` still rests on what the learner ?1 can read: a section that
 * `cited` (a learning's or lecture's publication) cites, in a live collection whose audience includes them, or their own
 * material in learning `learning`. Chats and the tutor output kept on boards check their evidence with it.
 */
export const evidenceReadable = (evidence: string, cited: string, learning: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${evidence}) e WHERE NOT (CASE WHEN json_extract(e.value, '$.ownMaterial') THEN EXISTS (
    SELECT 1 FROM learner_materials own WHERE own.user_id = ?1 AND own.learning_id = ${learning} AND own.id = json_extract(e.value, '$.id')
  ) ELSE EXISTS (
    SELECT 1 ${referenceJoins(cited, 'FROM')}
    WHERE ${sourceRead} AND m.id = json_extract(e.value, '$.id') AND m.published_revision = json_extract(e.value, '$.revision')
      AND json_extract(section.value, '$.id') = json_extract(e.value, '$.sectionId')
  ) END))`

interface LectureTeachingContext {
  id: string
  learningId: string
  revision: number
  publication: LectureInput & { media: LectureRecording | null; deck: LectureDeck }
  instructions: string | null
  guideRevision: number | null
}

interface LearningTeachingContext {
  id: string
  title: string
  description: string
  references: MaterialReference[]
  instructions: string | null
  guideRevision: number | null
}

/**
 * The quiz slides `slide` in the published deck of lecture `l` in learning `g` of collection `c`, with each one's question
 * `q` in the practice set release `r` of the learning's collection that the slide names, when the learner may practise
 * with that set: a quiz on a set outside the learner's reach is an unavailable source, which has no row.
 */
const quizSlides = `JOIN json_each(l.publication, '$.deck.slides') slide ON json_extract(slide.value, '$.layout') = 'quiz'
  JOIN catalog_releases r ON r.collection_id = g.collection_id
    AND (r.slug, r.version) = (json_extract(slide.value, '$.question.slug'), json_extract(slide.value, '$.question.version'))
    AND ${practiceRead}
  JOIN catalog_questions q ON q.release_id = r.id AND q.id = json_extract(slide.value, '$.question.id')`
const quizFields = `json_extract(slide.value, '$.id') AS slideId, r.id AS releaseId, ${questionFields}`

type QuizRow = QuestionRow & { slideId: string; releaseId: number }
type AnsweredQuizRow = QuizRow & { selected: string | null; correct: number | null; aiFeedback: string | null; answer: string | null; analysis: string | null }

function lectureQuiz(row: AnsweredQuizRow): LectureQuiz {
  const { slideId, selected, correct, aiFeedback, answer, analysis } = row
  return {
    slideId, question: questionFromRow(row),
    result: selected !== null && answer !== null ? { selected, correct: correct === 1, answer, analysis: analysis!, ...(aiFeedback && { aiFeedback }) } : null,
  }
}

type SummaryRow = Omit<LearningSummary, 'owned'> & { owned: number }
type CanvasRow = { revision: number | null; items: string | null; base: string }
const lectureCanvas = (row: CanvasRow): LearningCanvas =>
  ({ revision: row.revision, items: row.items ? JSON.parse(row.items) as CanvasItem[] : [], base: JSON.parse(row.base) as CanvasItem[] })
/** Lecture `l` is lecture ?3 of learning ?4: a learner reaches a lecture only through its learning. */
const lectureIn = 'l.id = ?3 AND l.learning_id = ?4'
type LectureRow = Omit<LearningOverview['lectures'][number], 'completed' | 'quizzes' | 'quizzesCorrect'> & { completed: number }

export class LearningRepository extends AccountRepository {
  /** The deployment's speech provider, which a lecture's prepared narration is read with. */
  private readonly speech: AiMedia['speech']

  constructor(c: RequestContext) {
    super(c)
    this.speech = c.get('aiMedia').speech
  }

  /** The learnings the account can open, and the collections it can create a learning of its own from. */
  async home(): Promise<Omit<LearningHome, 'recentSessions'>> {
    const [learnings, collections] = await this.db.batch([
      this.db.prepare(`SELECT ${learningFields} ${learningFrom} WHERE ${learningRead()}
        ORDER BY c.title COLLATE NOCASE, c.id, g.owner_id IS NOT NULL, title COLLATE NOCASE, g.id`).bind(...await this.args()),
      this.db.prepare(`SELECT c.id, c.title FROM collections c WHERE c.archived_at IS NULL AND ${collectionAccess('?1')}
        AND ${liveAccount('?1', learningAccess('learning.create'), '?2')} ORDER BY c.title COLLATE NOCASE, c.id`).bind(...await this.args()),
    ])
    return {
      learnings: (learnings.results as SummaryRow[]).map(row => ({ ...row, owned: row.owned === 1 })),
      collections: collections.results as LearningHome['collections'],
    }
  }

  async overview(id: string): Promise<LearningOverview | null> {
    const args = [...await this.args(), id] as const
    const attempt = attemptProgress('a')
    const where = `g.id = ?3 AND ${learningRead()}`
    const [details, modules, lectures, sections, boards, materials, attempts] = await this.db.batch([
      this.db.prepare(`SELECT ${learningFields}, g.published_revision AS revision,
        ${liveAccount('?1', learningEditor(), '?2')} AS canEdit ${learningFrom} WHERE ${where}`).bind(...args),
      this.db.prepare(`SELECT m.id, m.learning_id AS learningId,
        json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.position') AS position,
        json_extract(m.publication, '$.description') AS description, m.published_revision AS revision
        FROM learning_modules m JOIN learnings g ON g.id = m.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE ${where} AND ${visibleModule('m')} ORDER BY position, title COLLATE NOCASE, m.id`).bind(...args),
      this.db.prepare(`SELECT ${lectureFields},
        (SELECT COUNT(*) FROM (SELECT 1) ${quizSlides}) AS quizzes,
        (SELECT COUNT(*) FROM lecture_quiz_answers qa ${quizSlides}
          WHERE qa.user_id = ?1 AND qa.lecture_id = l.id AND qa.correct = 1 AND qa.slide_id = json_extract(slide.value, '$.id')
            AND (qa.release_id, qa.question_id) = (r.id, q.id)) AS quizzesCorrect
        ${lectureFrom} WHERE ${where} AND ${visibleLecture()} ORDER BY position, title COLLATE NOCASE, l.id`).bind(...args),
      this.db.prepare(`SELECT ${materialFields} ${learningFrom} ${referenceJoins('g.publication')}
        WHERE ${where} AND ${sourceRead} ORDER BY ref.key`).bind(...args),
      this.db.prepare(`SELECT b.id, b.title, b.goal, b.details_revision AS detailsRevision FROM learning_boards b
        JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE b.user_id = ?1 AND ${where} ORDER BY b.id DESC`).bind(...args),
      this.db.prepare(`SELECT s.id, s.title FROM learner_materials s
        JOIN learnings g ON g.id = s.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE s.user_id = ?1 AND ${where} ORDER BY s.title COLLATE NOCASE, s.id`).bind(...args),
      this.db.prepare(`SELECT a.id, a.lecture_id AS lectureId, ${attempt.status} AS status, a.updated_at AS updatedAt,
        ${attempt.answered} AS answered, ${attempt.correct} AS correct, ${attempt.questionCount} AS questionCount,
        (SELECT b.id FROM learning_boards b WHERE b.user_id = a.user_id AND b.attempt_id = a.id) AS mistakeBoardId
        FROM practice_attempts a JOIN learning_lectures l ON l.id = a.lecture_id
        JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE a.user_id = ?1 AND ${where} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?4`).bind(...args, learningLimits.checkpointAttempts),
    ])
    const row = details.results[0] as (SummaryRow & { revision: number; canEdit: number }) | undefined
    if (!row) return null
    return {
      ...row, owned: row.owned === 1, canEdit: row.canEdit === 1,
      modules: modules.results as LearningOverview['modules'],
      lectures: (lectures.results as (LectureRow & { quizzes: number; quizzesCorrect: number })[])
        .map(lecture => ({ ...lecture, completed: lecture.completed === 1 })),
      sections: (sections.results as MaterialRow[]).map(learningMaterial),
      boards: boards.results as LearningOverview['boards'],
      materials: materials.results as LearningOverview['materials'],
      attempts: attempts.results as LectureAttempt[],
    }
  }

  /** The sections the learning cites that the learner can still read, with their text. */
  async sections(id: string) {
    const { results } = await this.db.prepare(`SELECT ${materialFields} ${learningFrom} ${referenceJoins('g.publication')}
      WHERE g.id = ?3 AND ${learningRead()} AND ${sourceRead} ORDER BY ref.key`).bind(...await this.args(), id).all<MaterialRow>()
    return results.map(learningMaterial)
  }

  /** A published lecture with what the learner made of it: its cited sections, progress and quiz answers, and their layer over its canvas. */
  async lecture(learningId: string, id: string): Promise<{ lecture: LearningLecture; canvas: LearningCanvas } | null> {
    const args = [...await this.args(), id, learningId] as const
    const [details, sections, quizzes, canvas] = await this.db.batch([
      this.db.prepare(`SELECT ${lectureFields},
        json_extract(l.publication, '$.objectives') AS objectives,
        json_extract(l.publication, '$.links') AS links,
        json_extract(l.publication, '$.media') AS media,
        json_extract(l.publication, '$.deck') AS deck, ${narrationColumns('l.id')},
        (SELECT json_object('slug', r.slug, 'version', r.version, 'title', r.title)
          FROM catalog_releases r WHERE ${lecturePracticeRelease}
          AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}) AS practice
        ${lectureFrom} WHERE ${lectureIn} AND ${lectureRead()}`).bind(...args),
      this.db.prepare(`SELECT ${materialFields} ${lectureFrom} ${referenceJoins('l.publication')}
        WHERE ${lectureIn} AND ${lectureRead()} AND ${sourceRead} ORDER BY ref.key`).bind(...args),
      this.db.prepare(`SELECT ${quizFields}, qa.selected, qa.correct, qa.ai_feedback AS aiFeedback, k.answer, k.analysis
        ${lectureFrom} ${quizSlides}
        LEFT JOIN lecture_quiz_answers qa ON (qa.user_id, qa.lecture_id, qa.slide_id) = (?1, l.id, json_extract(slide.value, '$.id'))
          AND (qa.release_id, qa.question_id) = (r.id, q.id)
        LEFT JOIN catalog_answer_keys k ON qa.user_id IS NOT NULL AND (k.release_id, k.question_id) = (r.id, q.id)
        WHERE ${lectureIn} AND ${lectureRead()} ORDER BY slide.key`).bind(...args),
      this.canvasStatement(args),
    ])
    const row = details.results[0] as (LectureRow & NarrationColumns & { objectives: string; links: string; media: string | null; deck: string; practice: string | null }) | undefined
    const layer = canvas.results[0] as CanvasRow | undefined
    if (!row || !layer) return null
    const { completed, links, media, deck: deckJson, practice, clips, contentLocale, ...lecture } = row
    const deck = JSON.parse(deckJson) as LectureDeck
    return {
      lecture: {
        ...lecture, completed: completed === 1, links: JSON.parse(links), media: media ? JSON.parse(media) as LectureRecording : null,
        deck, narration: await narrationOf(this.speech, deck, { clips, contentLocale }), practice: practice && JSON.parse(practice), sections: (sections.results as MaterialRow[]).map(learningMaterial),
        quizzes: (quizzes.results as AnsweredQuizRow[]).map(lectureQuiz),
      },
      canvas: lectureCanvas(layer),
    }
  }

  /** The sections a published lecture of the learning cites that the learner can still read, with their text. */
  async lectureSections(learningId: string, id: string) {
    const { results } = await this.db.prepare(`SELECT ${materialFields} ${lectureFrom} ${referenceJoins('l.publication')}
      WHERE ${lectureIn} AND ${lectureRead()} AND ${sourceRead} ORDER BY ref.key`).bind(...await this.args(), id, learningId).all<MaterialRow>()
    return results.map(learningMaterial)
  }

  /** The learner's layer over lecture ?3 of learning ?4, with the lecture canvas beneath it. */
  private canvasStatement(args: readonly unknown[]) {
    return this.db.prepare(`SELECT board.revision, board.items, json_extract(l.publication, '$.items') AS base
      ${lectureFrom} LEFT JOIN lecture_boards board ON board.lecture_id = l.id AND board.user_id = ?1
      WHERE ${lectureIn} AND ${lectureRead()}`).bind(...args.slice(0, 4))
  }

  /** The learner's layer over a published lecture of the learning, with the lecture canvas beneath it. */
  async canvas(learningId: string, id: string): Promise<LearningCanvas | null> {
    const row = await this.canvasStatement([...await this.args(), id, learningId]).first<CanvasRow>()
    return row && lectureCanvas(row)
  }

  async saveCanvas(learningId: string, id: string, items: CanvasItem[], revision: number | null): Promise<LearningCanvas | null> {
    const row = await this.db.prepare(`INSERT INTO lecture_boards (user_id, lecture_id, items)
      SELECT ?1, l.id, ?5 ${lectureFrom} WHERE ${lectureIn} AND ${lectureRead()}
      AND (?6 IS NULL OR EXISTS (SELECT 1 FROM lecture_boards existing WHERE existing.user_id = ?1
        AND existing.lecture_id = l.id AND existing.revision = ?6))
      ON CONFLICT(user_id, lecture_id) DO UPDATE SET items = excluded.items, revision = lecture_boards.revision + 1
        WHERE lecture_boards.revision = ?6
      RETURNING revision, (SELECT json_extract(publication, '$.items') FROM learning_lectures WHERE id = ?3) AS base`)
      .bind(...await this.args(), id, learningId, JSON.stringify(items), revision).first<{ revision: number; base: string }>()
    return row ? { revision: row.revision, items, base: JSON.parse(row.base) as CanvasItem[] } : null
  }

  async canPlayMedia(learningId: string, id: string, media: string, revision: number) {
    return !!await this.db.prepare(`SELECT 1 ${lectureFrom}
      WHERE ${lectureIn} AND l.published_revision = ?5 AND json_extract(l.publication, '$.media.id') = ?6 AND ${lectureRead()}`)
      .bind(...await this.args(), id, learningId, revision, media).first()
  }

  async progress(learningId: string, id: string, revision: number, completed: boolean) {
    const result = await this.db.prepare(`INSERT INTO lecture_progress (user_id, lecture_id, revision, completed)
      SELECT ?1, l.id, l.published_revision, ?6 ${lectureFrom}
      WHERE ${lectureIn} AND l.published_revision = ?5 AND ${lectureRead()}
      ON CONFLICT(user_id, lecture_id) DO UPDATE SET revision = excluded.revision, completed = excluded.completed`)
      .bind(...await this.args(), id, learningId, revision, Number(completed)).run()
    return result.meta.changes === 1
  }

  /**
   * The document of published material revision `revision`, when the learner can read the material's collection: what a
   * slides player shows on a lecture or board.
   */
  async document(materialId: string, revision: number) {
    return this.db.prepare(`SELECT json_extract(m.publication, '$.document.id') AS id FROM study_materials m
      JOIN collections source ON source.id = m.collection_id
      WHERE m.id = ?3 AND m.published_revision = ?4 AND json_extract(m.publication, '$.document.id') IS NOT NULL
        AND ${sourceRead} AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}`)
      .bind(...await this.args(), materialId, revision).first<string>('id')
  }

  /**
   * Quiz slide `slideId` on a published lecture the learner can read, with its question, the key to grade it by, and when
   * the learner last answered it, which guards the answer this grading records.
   */
  async quiz(learningId: string, lectureId: string, slideId: string) {
    const row = await this.db.prepare(`SELECT ${quizFields}, k.answer, k.analysis,
        (SELECT answered_at FROM lecture_quiz_answers WHERE (user_id, lecture_id, slide_id) = (?1, l.id, ?5)) AS answeredAt
      ${lectureFrom} ${quizSlides}
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (r.id, q.id)
      WHERE ${lectureIn} AND json_extract(slide.value, '$.id') = ?5 AND ${lectureRead()}`)
      .bind(...await this.args(), lectureId, learningId, slideId).first<QuizRow & { answer: string; analysis: string; answeredAt: number | null }>()
    return row && { ...row, options: JSON.parse(row.options) as string[] }
  }

  /**
   * Records the learner's graded answer to a quiz slide, replacing the answer they had when grading began (`answeredAt`,
   * null for none), while the slide still asks that question and the learner still holds `operation`. Grading is not the
   * tutor, so a preview's quizzes are answered as the audience's are. A grading that finishes after a later answer was
   * recorded changes nothing.
   */
  async answerQuiz(learningId: string, lectureId: string, slideId: string, quiz: { releaseId: number; id: string; answeredAt: number | null },
    result: Pick<QuizResult, 'selected' | 'correct' | 'aiFeedback'>, operation: 'learning.read' | 'ai.learning_explain') {
    const saved = await this.db.prepare(`INSERT INTO lecture_quiz_answers
      (user_id, lecture_id, slide_id, release_id, question_id, selected, correct, ai_feedback, answered_at)
      SELECT ?1, l.id, ?5, r.id, q.id, ?8, ?9, ?10, MAX(?11, COALESCE(?12, 0) + 1) ${lectureFrom} ${quizSlides}
      WHERE ${lectureIn} AND json_extract(slide.value, '$.id') = ?5 AND r.id = ?6 AND q.id = ?7 AND ${lectureRead(operation, 'preview')}
        AND (?12 IS NOT NULL OR NOT EXISTS (SELECT 1 FROM lecture_quiz_answers WHERE (user_id, lecture_id, slide_id) = (?1, l.id, ?5)))
      ON CONFLICT(user_id, lecture_id, slide_id) DO UPDATE SET release_id = excluded.release_id, question_id = excluded.question_id,
        selected = excluded.selected, correct = excluded.correct, ai_feedback = excluded.ai_feedback, answered_at = excluded.answered_at
        WHERE lecture_quiz_answers.answered_at = ?12`)
      .bind(...await this.args(), lectureId, learningId, slideId, quiz.releaseId, quiz.id, result.selected, Number(result.correct), result.aiFeedback ?? null,
        Date.now(), quiz.answeredAt)
      .run()
    return saved.meta.changes === 1
  }

  /**
   * The learner's graded answers to the quiz slides `slideIds` on a lecture, with their questions and keys, for the tutor to
   * discuss. Slides the learner has not answered are left out, so the tutor never sees a key before the learner answers.
   */
  async quizResults(learningId: string, lectureId: string, slideIds: string[]) {
    if (!slideIds.length) return []
    const { results } = await this.db.prepare(`SELECT ${quizFields}, qa.selected, qa.correct, qa.ai_feedback AS aiFeedback,
        k.answer, k.analysis ${lectureFrom} ${quizSlides}
      JOIN lecture_quiz_answers qa ON (qa.user_id, qa.lecture_id, qa.slide_id) = (?1, l.id, json_extract(slide.value, '$.id'))
        AND (qa.release_id, qa.question_id) = (r.id, q.id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (r.id, q.id)
      WHERE ${lectureIn} AND json_extract(slide.value, '$.id') IN (SELECT value FROM json_each(?5)) AND ${lectureRead('ai.learning_explain')}
      ORDER BY slide.key`).bind(...await this.args(), lectureId, learningId, JSON.stringify(slideIds)).all<AnsweredQuizRow>()
    return results.map(lectureQuiz)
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

  /** What the tutor teaches from on a published lecture of the learning: its deck, its readable cited sections and its guide. */
  async lectureTeaching(learningId: string, id: string, operation: 'learning.read' | 'ai.learning_explain' = 'ai.learning_explain'): Promise<LectureTeachingContext | null> {
    const row = await this.db.prepare(`SELECT l.id, l.learning_id AS learningId, l.published_revision AS revision, l.publication,
      guide.publication AS instructions, guide.published_revision AS guideRevision, ${readableReferences('l.publication')} AS referencesJson
      ${lectureFrom} LEFT JOIN learning_guides guide ON guide.learning_id = g.id
      WHERE ${lectureIn} AND ${lectureRead(operation, 'audience')}`).bind(...await this.args(), id, learningId)
      .first<Omit<LectureTeachingContext, 'publication'> & { publication: string; referencesJson: string }>()
    if (!row) return null
    const { referencesJson, ...lecture } = row
    return { ...lecture, publication: { ...JSON.parse(lecture.publication) as LectureTeachingContext['publication'], references: JSON.parse(referencesJson) } }
  }

  /**
   * The teaching a Practice Tutor question gets: the guide and cited sections of the lecture whose checkpoint holds the
   * question, preferring the lecture that started the attempt, then the earliest such lecture the learner can read.
   */
  async practiceTeaching(practice: CatalogVersion, questionId: string, origin: string | null) {
    const row = await this.db.prepare(`SELECT guide.publication AS instructions, guide.published_revision AS guideRevision,
      l.id, l.published_revision AS lectureRevision, ${readableReferences('l.publication')} AS referencesJson,
      json_extract(l.publication, '$.deck') AS deck
      ${lectureFrom} LEFT JOIN learning_guides guide ON guide.learning_id = g.id
      WHERE (json_extract(l.publication, '$.practice.slug'), json_extract(l.publication, '$.practice.version')) = (?3, ?4)
        AND EXISTS (SELECT 1 FROM json_each(l.publication, '$.practice.questionIds') q WHERE q.value = ?5)
        AND ${visibleLecture()} AND ${readableLearning('g', 'c', '?1', 'audience')}
        AND ${liveAccount('?1', learningAccess('ai.practice_explain'), '?2')}
      ORDER BY l.id IS ?6 DESC, l.id LIMIT 1`)
      .bind(...await this.args(), practice.slug, practice.version, questionId, origin)
      .first<{ instructions: string | null; guideRevision: number | null; id: string; lectureRevision: number; referencesJson: string; deck: string }>()
    return {
      id: row?.id ?? null, lectureRevision: row?.lectureRevision ?? null, guideRevision: row?.guideRevision ?? null,
      instructions: row?.instructions ?? null,
      slides: row ? (JSON.parse(row.deck) as LectureDeck).slides.map(slideText) : [],
      references: row?.referencesJson ? JSON.parse(row.referencesJson) as MaterialReference[] : [],
    }
  }
}
