import type { CatalogSet, Question } from '@testready/shared'
import { collectionAccess, contentAccess, learningAccess, liveAccount, previewItem, type ContentReach } from '../platform/access-sql'
import { AccountRepository } from '../platform/request'

/** Whether the release `alias` is the newest version of its practice set. */
export const latestRelease = (alias: string) => `${alias}.version = (SELECT MAX(newest.version) FROM catalog_releases newest
  WHERE newest.slug = ${alias}.slug)`

/** The current time in epoch milliseconds, as SQL, for deadlines read in queries that also run inside batches. */
export const sqlNow = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"

/** Whether attempt `attempt` is over: submitted, or an exam whose deadline has passed. Never NULL, so it can be negated. */
export const attemptOver = (attempt = 'a') =>
  `(${attempt}.status = 'completed' OR (${attempt}.deadline_at IS NOT NULL AND ${attempt}.deadline_at <= ${sqlNow}))`

/** Whether the verdicts on attempt `attempt`'s answers may be shown: in practice as each is given, in an exam once it is over. */
export const verdictsShown = (attempt = 'a') => `(${attempt}.mode != 'exam' OR ${attemptOver(attempt)})`

/**
 * The progress of attempt `attempt`, as SQL expressions: whether it is over, how many questions it asks, how many the
 * learner answered, and how many of those are correct, which an exam in progress keeps to itself.
 */
export const attemptProgress = (attempt = 'a') => {
  const answers = `FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (${attempt}.user_id, ${attempt}.id)`
  return {
    status: `CASE WHEN ${attemptOver(attempt)} THEN 'completed' ELSE 'in_progress' END`,
    questionCount: `(SELECT COUNT(*) FROM attempt_questions aq WHERE (aq.user_id, aq.attempt_id) = (${attempt}.user_id, ${attempt}.id))`,
    answered: `(SELECT COUNT(*) ${answers})`,
    correct: `CASE WHEN ${verdictsShown(attempt)} THEN (SELECT COUNT(*) ${answers} AND p.correct = 1) ELSE 0 END`,
  }
}

/**
 * Whether `user` answered `question` in attempt `attempt` with a verdict they may see, in a collection whose audience
 * includes them: the answers the Practice Tutor may explain, which a preview does not include. Callers also check that
 * the account may use the tutor.
 */
export const reviewableAnswer = (user: string, attempt: string, question: string) => `EXISTS (
  SELECT 1 FROM practice_answers p JOIN practice_attempts a ON (a.user_id, a.id) = (p.user_id, p.attempt_id)
  JOIN collections c ON c.id = a.collection_id
  WHERE (p.user_id, p.attempt_id, p.question_id) = (${user}, ${attempt}, ${question}) AND ${verdictsShown('a')}
    AND ${collectionAccess(user)})`

/**
 * Whether the learner `user`'s latest answer with a shown verdict to question `question` in practice set `slug` was wrong.
 * Question ids stay the same across a set's releases.
 */
export const latestAnswerWrong = (user: string, question: string, slug: string) => `(SELECT latest.correct FROM practice_answers latest
  JOIN catalog_releases answered ON answered.id = latest.release_id
  JOIN practice_attempts shown ON (shown.user_id, shown.id) = (latest.user_id, latest.attempt_id)
  WHERE latest.user_id = ${user} AND latest.question_id = ${question} AND answered.slug = ${slug} AND ${verdictsShown('shown')}
  ORDER BY latest.submission_order DESC LIMIT 1) = 0`

/**
 * SQL that admits a question of `release` in `collection` as published to `account`: the latest release of a live
 * collection the account may open, through its audience or, with `reach` 'preview', because the release's practice set is
 * a preview item. Callers also check that the account may use the feature that shows it.
 */
export const visibleQuestion = (account: string, release = 'r', collection = 'c', reach: ContentReach = 'preview') =>
  `${collection}.archived_at IS NULL AND ${reach === 'preview'
    ? contentAccess(account, collection, previewItem(collection, 'practice_set', `${release}.slug`))
    : collectionAccess(account, collection)} AND ${latestRelease(release)}`

/** Learner-visible fields of a question row aliased as `q`. */
export const questionFields = `q.id, q.question_type AS type, q.stem, q.options,
  CASE WHEN q.image_id IS NOT NULL THEN json_object('id', q.image_id, 'description', q.image_description) END AS image`

type LearnerQuestion = Pick<Question, 'id' | 'type' | 'stem' | 'options' | 'image'>
export type QuestionRow = Omit<LearnerQuestion, 'options' | 'image'> & { options: string; image: string | null }

export function questionFromRow({ id, type, stem, options, image }: QuestionRow): LearnerQuestion {
  return { id, type, stem, options: JSON.parse(options), ...(image !== null && { image: JSON.parse(image) }) }
}

/**
 * The practice sets the signed-in account can practise: the latest release of each, in collections it may open, with how
 * many of its questions the account last answered wrongly.
 */
export class CatalogRepository extends AccountRepository {
  async list(): Promise<CatalogSet[]> {
    const { results } = await this.db.prepare(`
      SELECT r.slug, r.version, r.title, (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount,
        c.title AS collectionTitle,
        EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.question_type = 'short_answer') AS requiresAiGrading,
        (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id AND ${latestAnswerWrong('?1', 'q.id', 'r.slug')}) AS mistakeCount
      FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE ${visibleQuestion('?1')} AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}
      ORDER BY c.title, r.title, r.slug
    `).bind(...await this.args()).all<Omit<CatalogSet, 'requiresAiGrading'> & { requiresAiGrading: number }>()
    return results.map(set => ({ ...set, requiresAiGrading: set.requiresAiGrading === 1 }))
  }
}
