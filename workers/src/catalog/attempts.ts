import { itemView, type Item, type ItemResponse, type ItemView, type LearnerQuestion } from '@testready/shared'
import { collectionAccess, learningAccess, liveAccount, sqlNow, type ContentReach } from '../platform/access-sql'
import { lessonStopsOf } from '../platform/lesson-pages'
import { lectureFrom, lectureRead } from '../platform/learning-visibility'

/**
 * The one store of graded answers (design/learning.md §6), after Moodle's question engine: an attempt (`attempts`) runs
 * items, each a slot (`attempt_items`) that names its item by source (a practice set's question at a release, or a
 * question stop of a lecture's lesson at a published revision), and each answer to a slot is graded by `gradeResponse` and
 * kept (`attempt_answers`). Practice, checkpoints, exams, lessons and practising mistakes all run attempts. This module
 * holds the SQL they share, below every layer that reads attempts, so the tutor, Learning and Practice keep one definition
 * without Learning importing Practice: whether an attempt is over and its verdicts show, its progress, an item's key and
 * who may see it, which answers the Practice Tutor may explain, and a learner's mistakes with the one query that lists them.
 */

/** Joins the answers `answer` to the slot `slot`. */
export const slotAnswers = (slot = 'i', answer = 'x') =>
  `attempt_answers ${answer} ON (${answer}.user_id, ${answer}.attempt_id, ${answer}.position) = (${slot}.user_id, ${slot}.attempt_id, ${slot}.position)`

/** Whether attempt `attempt` is over: submitted, or an exam whose deadline has passed. Never NULL, so it can be negated. */
export const attemptOver = (attempt = 'a') =>
  `(${attempt}.status = 'completed' OR (${attempt}.deadline_at IS NOT NULL AND ${attempt}.deadline_at <= ${sqlNow}))`

/** Whether the verdicts on attempt `attempt`'s answers may be shown: as each is given, but in an exam once it is over. */
export const verdictsShown = (attempt = 'a') => `(${attempt}.mode != 'exam' OR ${attemptOver(attempt)})`

/**
 * The progress of attempt `attempt`, as SQL expressions: whether it is over, how many items it asks, how many the learner
 * answered, and how many of those are correct, which an exam in progress keeps to itself. Practice and exams answer an
 * item once, so an answer counts its item.
 */
export const attemptProgress = (attempt = 'a') => {
  const answers = `FROM attempt_answers p WHERE (p.user_id, p.attempt_id) = (${attempt}.user_id, ${attempt}.id)`
  return {
    status: `CASE WHEN ${attemptOver(attempt)} THEN 'completed' ELSE 'in_progress' END`,
    questionCount: `(SELECT COUNT(*) FROM attempt_items aq WHERE (aq.user_id, aq.attempt_id) = (${attempt}.user_id, ${attempt}.id))`,
    answered: `(SELECT COUNT(*) ${answers})`,
    correct: `CASE WHEN ${verdictsShown(attempt)} THEN (SELECT COUNT(*) ${answers} AND p.correct = 1) ELSE 0 END`,
  }
}

/**
 * A question stop's place in the lesson (see `lessonStopsOf`), as one number that orders stops as the lesson plays: its
 * page's position, and within the page its step's place as a fraction below one.
 */
const stopOrder = (stop = 'stop') => `(${stop}_page.position + ${stop}_step.key * 1.0 / json_array_length(${stop}_page.page, '$.steps'))`

/**
 * The whole item, with its key, that `item` names (a slot, or any row with its columns: `release_id`, or `lecture_id` and
 * `lecture_revision`, and `question_id`): a practice set's question from `catalog_answer_keys`, or a lesson's question
 * stop from its lecture while the lecture is published at that revision. NULL once the item is gone. Grading reads it,
 * and a lesson's question is shown from it only as `itemView`; a learner sees a key only through `answerKeyFor`.
 */
export const itemKey = (item = 'i') => `CASE WHEN ${item}.release_id IS NOT NULL
  THEN (SELECT k.item FROM catalog_answer_keys k WHERE (k.release_id, k.question_id) = (${item}.release_id, ${item}.question_id))
  ELSE (SELECT json_extract(key_stop.value, '$.item') FROM learning_lectures key_lecture JOIN ${lessonStopsOf('key_lecture.id', 'publication', 'key_stop')}
    WHERE key_lecture.id = ${item}.lecture_id AND key_lecture.published_revision = ${item}.lecture_revision
      AND json_extract(key_stop.value, '$.id') = ${item}.question_id LIMIT 1) END`

/**
 * The one rule for the answer key: learner `user`, signed in with session `token`, may see the key of an item they
 * answered (its correct options or accepted answers, the reference answer, feedback per option, the explanation, and the
 * tutor's judgement of their written answer) only with `practice.answers`. Every read that shows a key to a learner or to
 * their tutor takes it through `answerKeyFor`.
 */
const answerKeyShown = (user: string, token: string) => liveAccount(user, learningAccess('practice.answers'), token)

/** The key of the item `item` names (see `itemKey`) for learner `user` signed in with `token`, or NULL when `answerKeyShown` denies it. */
export const answerKeyFor = (user: string, token: string, item = 'i') => `CASE WHEN ${answerKeyShown(user, token)} THEN ${itemKey(item)} END`

/** Joins the practice set question `q` that the item `item` names, if it names one. */
export const itemQuestionJoin = (item = 'i') => `LEFT JOIN catalog_questions q ON (q.release_id, q.id) = (${item}.release_id, ${item}.question_id)`
/** The question the item `item` names, as columns `itemQuestion` reads; joins `itemQuestionJoin`. */
export const itemQuestionFields = (item = 'i', visible = '1') => `CASE WHEN ${visible} THEN ${item}.question_id END AS id,
  CASE WHEN ${visible} THEN q.item END AS item,
  CASE WHEN ${visible} AND q.image_id IS NOT NULL THEN json_object('id', q.image_id, 'description', q.image_description) END AS image,
  CASE WHEN ${visible} AND ${item}.lecture_id IS NOT NULL THEN ${itemKey(item)} END AS lessonItem`
export type ItemQuestionRow = { id: string; item: string | null; image: string | null; lessonItem: string | null }

/**
 * The question an item asks as learners see it, without its key: a practice set's question as stored for learners, with
 * its image, or the view of a lesson's question. Null once the item is gone.
 */
export function itemQuestion({ id, item, image, lessonItem }: ItemQuestionRow): LearnerQuestion | null {
  if (item !== null) return { id, item: JSON.parse(item) as ItemView, ...(image !== null && { image: JSON.parse(image) }) }
  return lessonItem === null ? null : { id, item: itemView(JSON.parse(lessonItem) as Item) }
}

/**
 * Whether `user` answered the practice set question `question` in attempt `attempt` with a verdict they may see, in a
 * collection whose audience includes them: the answers the Practice Tutor may explain, which a preview does not include.
 * Callers also check that the account may use the tutor.
 */
export const reviewableAnswer = (user: string, attempt: string, question: string) =>
  `EXISTS (SELECT 1 FROM ${reviewedAnswers()} WHERE ${reviewedAnswer(user, attempt, question)})`

/** The rows `reviewedAnswer` selects from: attempt `a`, its item `i`, the slot's answer `x` and the collection `c`, for a FROM the caller extends. */
export const reviewedAnswers = () => `attempts a JOIN attempt_items i ON (i.user_id, i.attempt_id) = (a.user_id, a.id) JOIN ${slotAnswers()}
  JOIN collections c ON c.id = a.collection_id`
/** SQL on `reviewedAnswers`: the row is the answer `reviewableAnswer` admits. */
export const reviewedAnswer = (user: string, attempt: string, question: string) => `(a.user_id, a.id) = (${user}, ${attempt})
  AND i.release_id IS NOT NULL AND i.question_id = ${question} AND ${verdictsShown('a')} AND ${collectionAccess(user)}`

/**
 * An item as a learner's mistakes know it, whatever release or revision they answered it at: SQL expressions for its
 * practice set's slug and its lecture (one of them NULL) and its question id. Question ids stay the same across a set's
 * releases, and object ids across a lesson's revisions.
 */
export interface MistakeItem {
  set: string
  lecture: string
  question: string
}

/**
 * The learner `user`'s latest graded answer to `item` with a verdict they may see, in any attempt, as `column` (a SQL
 * expression over the answer `latest`).
 */
const latestAnswer = (column: string, user: string, { set, lecture, question }: MistakeItem) => `(SELECT ${column}
  FROM attempt_items answered JOIN ${slotAnswers('answered', 'latest')}
  JOIN attempts shown ON (shown.user_id, shown.id) = (answered.user_id, answered.attempt_id)
  WHERE answered.user_id = ${user} AND answered.question_id = ${question} AND ${verdictsShown('shown')}
    AND (answered.lecture_id = ${lecture}
      OR (SELECT answered_set.slug FROM catalog_releases answered_set WHERE answered_set.id = answered.release_id) = ${set})
  ORDER BY latest.submission_order DESC LIMIT 1)`

/**
 * The one rule for a mistake: the learner `user`'s mistake on `item` is open while their latest answer to it (in a lesson,
 * practice, a checkpoint, an exam once over, or practising their mistakes) is wrong; a later right answer closes it, and a
 * later wrong one opens it again. Every list of mistakes, and every attempt or Mistake board made from one, reads it.
 */
export const openMistake = (user: string, item: MistakeItem) => `${latestAnswer('latest.correct', user, item)} = 0`

/**
 * The rows of items a list of mistakes reads, the question stops of lessons among them, `lessonItems` gives: published
 * lecture `l`'s question stops, for each lecture of learning `g` in collection `c` where `where` holds that the learner ?1,
 * signed in with session ?2, reads (`lectureRead`) through `reach`, one per lecture and question object. Every part of a
 * list's items has these columns, in this order: the lecture the item is in (`in_lecture`, NULL for a practice set's own
 * question), its `source` ('lesson', 'checkpoint' or 'practice'), the `title` of where it is from (its lecture's, or its
 * practice set's), a slot's columns naming it (`release_id`, or `lecture_id` and `lecture_revision`, and `question_id`), its
 * practice set's `slug`, its order there (`item_order`: as its lesson first asks it), and its lecture's place in the
 * syllabus (`module_position`, `lecture_position`).
 */
export const lessonItems = (where: string, reach: ContentReach) => `SELECT l.id AS in_lecture, 'lesson' AS source,
    json_extract(l.publication, '$.title') AS title, NULL AS release_id, l.id AS lecture_id, l.published_revision AS lecture_revision,
    json_extract(stop.value, '$.id') AS question_id, NULL AS slug, MIN(${stopOrder()}) AS item_order,
    json_extract(m.publication, '$.position') AS module_position, json_extract(l.publication, '$.position') AS lecture_position
  ${lectureFrom} JOIN learning_modules m ON m.id = l.published_module_id JOIN ${lessonStopsOf('l.id', 'publication')}
  WHERE ${where} AND ${lectureRead('learning.read', reach)}
  GROUP BY l.id, question_id`

/** The item a row `li` of a list's items names, as the learner's mistakes know it. */
const rowItem: MistakeItem = { set: 'li.slug', lecture: 'li.lecture_id', question: 'li.question_id' }
/** The learner ?1's mistake on the item of the row `li` of a list's items is open. */
export const openRowMistake = openMistake('?1', rowItem)

/** The latest response alone, for a board that only lays out the question and the learner's words. */
export const mistakeResponse = latestAnswer('latest.response', '?1', rowItem)

/**
 * The query for mistakes with verdicts: the learner ?1's open mistakes among the rows of `items` (a table of `lessonItems`'
 * columns), each row with its item as learners see it (`itemQuestionFields`), their latest answer to it (`latest`: its
 * response, when they gave it, the tutor's judgement of a written answer, and its `order` among all their answers), and
 * its key as `key` (a SQL expression over the row `li`, from `answerKeyFor`) allows. Callers order and bound it.
 */
export const openMistakes = (items: string, key: string) => `SELECT li.*, ${itemQuestionFields('li')},
    ${latestAnswer(`json_object('response', json(latest.response), 'answeredAt', latest.answered_at, 'aiFeedback', latest.ai_feedback,
      'order', latest.submission_order)`, '?1', rowItem)} AS latest,
    ${key} AS key
  FROM ${items} li ${itemQuestionJoin('li')} WHERE ${openRowMistake}`
export type OpenMistakeRow = ItemQuestionRow & {
  in_lecture: string | null; source: 'lesson' | 'checkpoint' | 'practice'; title: string; slug: string | null; lecture_id: string | null
  latest: string; key: string | null
}

/**
 * An open mistake of `openMistakes` as its list shows it: the question as learners see it, the learner's latest answer to
 * it, and its key when they may see it; null once the item is gone.
 */
export function openMistakeOf(row: ItemQuestionRow & Pick<OpenMistakeRow, 'latest' | 'key'>) {
  const question = itemQuestion(row)
  if (!question) return null
  const latest = JSON.parse(row.latest) as { response: ItemResponse; answeredAt: number; aiFeedback: string | null }
  return { question, response: latest.response, answeredAt: latest.answeredAt, aiFeedback: latest.aiFeedback, key: row.key === null ? null : JSON.parse(row.key) as Item }
}
