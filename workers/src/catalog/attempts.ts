import { itemView, type AttemptKind, type Item, type ItemResponse, type ItemView, type LearnerQuestion } from '@testready/shared'
import { collectionOpen, learnerMay, learningOpens, lectureOpens } from '../access/conditions'
import { me } from '../access/repository'
import { allowed } from '../access/rule'
import { sqlNow } from '../platform/access-sql'
import { lessonStopsOf } from '../platform/lesson-pages'
import { newestRelease } from './releases'

/**
 * The one store of graded answers, after Moodle's question engine: an attempt (`attempts`) asks items (`attempt_items`),
 * each naming a practice set's question at a version or a question stop of a lecture's lesson at a revision, and keeps
 * each graded answer (`attempt_answers`). Practice, checkpoints, exams, lessons and practising mistakes are all attempts,
 * told apart by their `kind`.
 *
 * This is the SQL they share, below every module that reads attempts. ?1 is the organization and ?2 the session, and a
 * statement that names the member begins with `withMe`.
 */

interface AttemptRules {
  /** When the learner sees whether an answer is right. */
  verdicts: 'at_once' | 'when_over'
  /** What becomes of an answer: it stands, a later one replaces it until the attempt is over, or every one is kept. */
  answers: 'stand' | 'replaced' | 'all_kept'
  /** Which questions a finished attempt goes over. */
  reviews: 'answered' | 'all'
}
const practising: AttemptRules = { verdicts: 'at_once', answers: 'stand', reviews: 'answered' }
/** How each kind of attempt treats its answers. The engine and its SQL read this, and nothing else asks for a kind's name. */
export const attemptRules: Record<AttemptKind, AttemptRules> = {
  set: practising, checkpoint: practising, mistakes: practising,
  exam: { verdicts: 'when_over', answers: 'replaced', reviews: 'all' },
  lesson: { verdicts: 'at_once', answers: 'all_kept', reviews: 'answered' },
}
/** Attempt `attempt` is of a kind whose rules hold `rule`. */
export const kindWhere = (attempt: string, rule: (rules: AttemptRules) => boolean) =>
  `${attempt}.kind IN (${(Object.keys(attemptRules) as AttemptKind[]).filter(kind => rule(attemptRules[kind])).map(kind => `'${kind}'`).join(', ')})`
/** The SQL expression for the kind of attempt `attempt`. */
const byKind = (attempt: string, sql: Record<AttemptKind, string>) =>
  `CASE ${attempt}.kind ${(Object.keys(sql) as AttemptKind[]).map(kind => `WHEN '${kind}' THEN ${sql[kind]}`).join(' ')} END`

/** Joins the items `item` of attempt `attempt`. */
export const attemptItems = (attempt = 'a', item = 'i') =>
  `attempt_items ${item} ON (${item}.organization_id, ${item}.member_id, ${item}.attempt_id) = (${attempt}.organization_id, ${attempt}.member_id, ${attempt}.id)`
/** Joins the answers `answer` to the item `item` of an attempt. */
export const itemAnswers = (item = 'i', answer = 'x') => `attempt_answers ${answer} ON (${answer}.organization_id, ${answer}.member_id, ${answer}.attempt_id, ${answer}.position)
  = (${item}.organization_id, ${item}.member_id, ${item}.attempt_id, ${item}.position)`
/** The answers `p` of attempt `attempt`, for a `FROM`. Practice and exams keep one answer to an item, so each counts an item. */
const answersOf = (attempt: string) => `attempt_answers p WHERE (p.organization_id, p.member_id, p.attempt_id) = (${attempt}.organization_id, ${attempt}.member_id, ${attempt}.id)`

/** Whether attempt `attempt` is over: submitted, or an exam past its deadline. Never NULL, so it can be negated. */
export const attemptOver = (attempt = 'a') =>
  `(${attempt}.status = 'completed' OR (${attempt}.deadline_at IS NOT NULL AND ${attempt}.deadline_at <= ${sqlNow}))`
/** Whether the verdicts on attempt `attempt`'s answers show: as each is given, but in an exam once it is over. */
export const verdictsShown = (attempt = 'a') => `(${kindWhere(attempt, rules => rules.verdicts === 'at_once')} OR ${attemptOver(attempt)})`

/** The progress of attempt `attempt`, as columns. An exam under way keeps to itself how many answers are right. */
export const attemptProgress = (attempt = 'a') => `CASE WHEN ${attemptOver(attempt)} THEN 'completed' ELSE 'in_progress' END AS status,
  ${attempt}.question_count AS questionCount, (SELECT COUNT(*) FROM ${answersOf(attempt)}) AS answered,
  CASE WHEN ${verdictsShown(attempt)} THEN (SELECT COUNT(*) FROM ${answersOf(attempt)} AND p.correct = 1) ELSE 0 END AS correct`
/** The positions of attempt `attempt` the learner has answered, as a JSON array. */
export const answeredPositions = (attempt = 'a') => `(SELECT json_group_array(p.position ORDER BY p.position) FROM ${answersOf(attempt)})`
/** The positions of attempt `attempt` answered wrongly, as a JSON array: none before their verdicts show. */
export const wrongPositions = (attempt = 'a') => `(SELECT json_group_array(p.position ORDER BY p.position) FROM ${answersOf(attempt)} AND p.correct = 0 AND ${verdictsShown(attempt)})`

/** A question stop's place in its lesson as one number: its page's position, and its step's place on the page as a fraction. */
const stopOrder = '(stop_page.position + stop_step.key * 1.0 / json_array_length(stop_page.page, \'$.steps\'))'

/**
 * The whole item, with its key, that `item` names (a row with an attempt item's columns): a practice set's question, or a
 * lesson's question stop while its lecture is published at that revision; NULL once it is gone. Grading reads it. What a
 * learner sees of a key comes through `keyShown`, and of a lesson's question through `itemView`.
 */
export const itemKey = (item = 'i') => `CASE WHEN ${item}.practice_set_id IS NOT NULL
  THEN (SELECT k.item FROM catalog_answer_keys k WHERE (k.organization_id, k.practice_set_id, k.version, k.question_id) = (?1, ${item}.practice_set_id, ${item}.version, ${item}.question_id))
  ELSE (SELECT json_extract(key_stop.value, '$.item') FROM learning_lectures key_lecture JOIN ${lessonStopsOf('key_lecture.id', 'publication', 'key_stop')}
    WHERE key_lecture.organization_id = ?1 AND key_lecture.id = ${item}.lecture_id AND key_lecture.published_revision = ${item}.lecture_revision
      AND json_extract(key_stop.value, '$.id') = ${item}.question_id LIMIT 1) END`

/** The resource through which attempt `a` meets the practice set question `i` it asks: its exam, or the question's set. */
export const metThrough = byKind('a', { set: 'i.practice_set_id', checkpoint: 'i.practice_set_id', mistakes: 'i.practice_set_id', exam: 'a.exam_id', lesson: 'NULL' })

const practiceAt = (place: string) => `(${collectionOpen('a.collection_id')} AND ${allowed('practice.view', place)})`
/** The source of attempt `a` still opens for the learner, so they may go on with it or look back at it. Learning runs a lesson's. */
export const attemptOpens = byKind('a', {
  set: practiceAt('a.practice_set_id'), checkpoint: practiceAt('a.practice_set_id'), exam: practiceAt('a.exam_id'),
  mistakes: `EXISTS (SELECT 1 FROM learnings missed WHERE missed.organization_id = ?1 AND missed.id = a.learning_id AND ${learningOpens('missed')})`, lesson: '0',
})
/** Item `i` of attempt `a`, whose source opens, does too: mistakes come from several lectures and sets, each with its own access. */
export const itemOpens = byKind('a', {
  set: '1', checkpoint: '1', exam: '1', lesson: '0',
  mistakes: `CASE WHEN i.lecture_id IS NULL THEN ${practiceAt('i.practice_set_id')} ELSE EXISTS (SELECT 1 FROM learning_lectures asking JOIN learnings held ON held.organization_id = ?1 AND held.id = asking.learning_id
    WHERE asking.organization_id = ?1 AND asking.id = i.lecture_id AND ${lectureOpens('asking', 'held')}) END`,
})
/** The learner may answer item `i` of attempt `a`: a practice set's question takes `practice.submit`, a lesson's only the lesson. */
export const mayAnswer = `(i.lecture_id IS NOT NULL OR ${allowed('practice.submit', metThrough)})`

/**
 * The one rule for the answer key: whether the learner may see the key of the question `item`, once they answered it, and
 * the tutor's judgement of a written answer. It takes `practice.answers` where they met the question: the place `through`
 * (a SQL expression) of a practice set's, and the lecture of a lesson's.
 */
export const keyShown = (item: string, through: string) => `CASE WHEN ${item}.lecture_id IS NULL THEN ${allowed('practice.answers', through)}
  ELSE EXISTS (SELECT 1 FROM learning_lectures taught JOIN learnings owning ON owning.organization_id = ?1 AND owning.id = taught.learning_id
    WHERE taught.organization_id = ?1 AND taught.id = ${item}.lecture_id AND ${learnerMay('practice.answers', 'taught.id', 'owning')}) END`

/** Joins the practice set question `q` that `item` names, if it names one. */
export const itemQuestionJoin = (item = 'i') =>
  `LEFT JOIN catalog_questions q ON (q.organization_id, q.practice_set_id, q.version, q.id) = (?1, ${item}.practice_set_id, ${item}.version, ${item}.question_id)`
/** The question `item` names while `visible` holds, as columns `itemQuestion` reads; joins `itemQuestionJoin`. */
export const itemQuestionFields = (item = 'i', visible = '1') => `CASE WHEN ${visible} THEN ${item}.question_id END AS id, CASE WHEN ${visible} THEN q.item END AS item,
  CASE WHEN ${visible} AND q.image_id IS NOT NULL THEN json_object('id', q.image_id, 'description', q.image_description) END AS image,
  CASE WHEN ${visible} AND ${item}.lecture_id IS NOT NULL THEN ${itemKey(item)} END AS lessonItem`
export type ItemQuestionRow = { id: string; item: string | null; image: string | null; lessonItem: string | null }

/** The question an item asks as learners see it, without its key; null once the item is gone. */
export function itemQuestion({ id, item, image, lessonItem }: ItemQuestionRow): LearnerQuestion | null {
  if (item !== null) return { id, item: JSON.parse(item) as ItemView, ...(image !== null && { image: JSON.parse(image) }) }
  return lessonItem === null ? null : { id, item: itemView(JSON.parse(lessonItem) as Item) }
}

/**
 * The member's open mistakes, as the table `open_mistakes` of a statement after `withMe`: each question whose latest
 * answer with a verdict they may see, in any attempt, is wrong, with that answer. It begins at their wrong answers, so it
 * reads what they got wrong and never the whole of a practice set. A question keeps its id across a set's releases, and
 * an object across a lesson's revisions, so a mistake names neither.
 */
export const openMistakes = `open_mistakes AS MATERIALIZED (SELECT i.practice_set_id, i.lecture_id, i.question_id, x.response, x.ai_feedback, x.answered_at, x.submission_order
  FROM attempt_answers x JOIN attempt_items i ON (i.organization_id, i.member_id, i.attempt_id, i.position) = (x.organization_id, x.member_id, x.attempt_id, x.position)
    JOIN attempts a ON (a.organization_id, a.member_id, a.id) = (x.organization_id, x.member_id, x.attempt_id)
  WHERE x.organization_id = ?1 AND x.member_id = ${me} AND x.correct = 0 AND ${verdictsShown('a')} AND NOT EXISTS (
    SELECT 1 FROM attempt_items again JOIN ${itemAnswers('again', 'later')} JOIN attempts then_a ON (then_a.organization_id, then_a.member_id, then_a.id) = (again.organization_id, again.member_id, again.attempt_id)
    WHERE (again.organization_id, again.member_id, again.question_id) = (i.organization_id, i.member_id, i.question_id) AND again.practice_set_id IS i.practice_set_id
      AND again.lecture_id IS i.lecture_id AND later.submission_order > x.submission_order AND ${verdictsShown('then_a')}))`

/**
 * The mistakes of `open_mistakes` that practising their set asks, as the table `set_mistakes`: those its newest release
 * still holds. SQLite keeps the order of a CROSS JOIN, so this reads outward from the few mistakes, never from the
 * questions; so does `learningMistakes`.
 */
export const setMistakes = `set_mistakes AS (SELECT m.practice_set_id, r.version, m.question_id, q.position, m.submission_order FROM open_mistakes m
  CROSS JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = m.practice_set_id AND ${newestRelease('r')}
  CROSS JOIN catalog_questions q ON (q.organization_id, q.practice_set_id, q.version, q.id) = (?1, r.practice_set_id, r.version, m.question_id))`

/** The order of a learning's mistakes: its syllabus, and in a lecture the lesson's questions before its checkpoint's. */
export const mistakeOrder = ['module_position', 'module_id', 'lecture_position', 'in_lecture', 'checkpoint', 'item_order', 'question_id']

/**
 * The mistakes of `open_mistakes` that belong to learnings, as the table `learning_mistakes`: the question stops their
 * published lessons still ask, and their checkpoints' questions, where the lecture `l` of the learning `g` holds
 * `opens` and a checkpoint's practice set holds `asks`. Each is a row with an attempt item's columns, as its lecture asks
 * it now, once in a learning: at the first lecture that asks it. The index is named because SQLite, which keeps no
 * statistics here, takes an organization to have about ten lectures and would read them all for each mistake.
 */
export const learningMistakes = (opens: string, asks: (set: string, collection: string) => string) => {
  const places = `l.id AS in_lecture, l.learning_id, json_extract(l.publication, '$.title') AS title, json_extract(shelf.publication, '$.position') AS module_position, shelf.id AS module_id,
      json_extract(l.publication, '$.position') AS lecture_position`
  const lectures = `JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id JOIN learning_modules shelf ON shelf.organization_id = ?1 AND shelf.id = l.published_module_id`
  const answer = 'm.response, m.ai_feedback, m.answered_at, m.submission_order'
  return `learning_mistakes AS (SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY learning_id, practice_set_id, lecture_id, question_id ORDER BY ${mistakeOrder.join(', ')}) AS met FROM (
    SELECT ${places}, 0 AS checkpoint, NULL AS practice_set_id, NULL AS version, l.id AS lecture_id, l.published_revision AS lecture_revision, m.question_id, MIN(${stopOrder}) AS item_order, ${answer}
      FROM open_mistakes m CROSS JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = m.lecture_id ${lectures} JOIN ${lessonStopsOf('l.id', 'publication')} AND json_extract(stop.value, '$.id') = m.question_id
      WHERE ${opens} GROUP BY l.id, m.question_id
    UNION ALL SELECT ${places}, 1, q.practice_set_id, q.version, NULL, NULL, q.id, asked.key, ${answer}
      FROM open_mistakes m CROSS JOIN learning_lectures l INDEXED BY learning_lectures_checkpoint ON l.organization_id = ?1 AND l.checkpoint_set_id = m.practice_set_id ${lectures}
        JOIN json_each(l.publication, '$.practice.questionIds') asked ON asked.value = m.question_id
        CROSS JOIN catalog_questions q ON (q.organization_id, q.practice_set_id, q.version, q.id) = (?1, m.practice_set_id, json_extract(l.publication, '$.practice.version'), m.question_id)
      WHERE ${opens} AND ${asks('m.practice_set_id', 'g.collection_id')})) WHERE met = 1)`
}

export type MistakeAnswerRow = { response: string; ai_feedback: string | null; answered_at: number; key: string | null }
/** An open mistake's answer and, when the learner may see them, its key and the tutor's judgement of it. */
export const mistakeAnswer = ({ response, ai_feedback: aiFeedback, answered_at: answeredAt, key }: MistakeAnswerRow) => ({
  response: JSON.parse(response) as ItemResponse, answeredAt, key: key === null ? null : JSON.parse(key) as Item, ...key !== null && aiFeedback !== null && { aiFeedback },
})
