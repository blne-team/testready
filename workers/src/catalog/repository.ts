import { pageLimits, type CatalogSet, type CatalogSetPage } from '@testready/shared'
import { collectionAccess, contentAccess, learningAccess, liveAccount, paidAccess, previewItem, type ContentReach } from '../platform/access-sql'
import { pageOf } from '../platform/http'
import { AccountRepository, afterCursor, sortCursor, sortCursorOf, type SortCursor } from '../platform/request'
import { openMistake } from './attempts'

/**
 * The published catalog in SQL: the latest-release predicate and the visibility of published questions, which the
 * tutor, Learning, Practice and the manager workspace share.
 */

/** Whether the release `alias` is the newest version of its practice set. */
export const latestRelease = (alias: string) => `${alias}.version = (SELECT MAX(newest.version) FROM catalog_releases newest
  WHERE newest.slug = ${alias}.slug)`

/**
 * Whether the release `alias` is one learners practise, search and the tutor reads: not an exam-only release, whose
 * questions only its collection's exams ask (`PracticeSetSummary.examOnly`).
 */
export const practisedRelease = (alias: string) => `${alias}.exam_only = 0`

/** Whether a published lecture's checkpoint pins the release named by `slug` and `version`. */
export const checkpointReleaseMatches = (publication: string, slug: string, version: string) =>
  `(json_extract(${publication}, '$.practice.slug'), json_extract(${publication}, '$.practice.version')) = (${slug}, ${version})`

/**
 * SQL that admits a question of `release` in `collection` as published to `account`: the latest release, when learners
 * practise it (`practisedRelease`), of a live collection the account may open, through its audience or, with `reach`
 * 'preview', because the release's practice set is a preview item. Callers also check that the account may use the
 * feature that shows it.
 */
export const visibleQuestion = (account: string, release = 'r', collection = 'c', reach: ContentReach = 'preview') =>
  `${reach === 'preview'
    ? contentAccess(account, collection, previewItem(collection, 'practice_set', `${release}.slug`))
    : collectionAccess(account, collection)} AND ${latestRelease(release)} AND ${practisedRelease(release)}`

/** Whether release `r` has a question only the tutor can grade: a written answer. */
export const judgedRelease = (release = 'r') =>
  `EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = ${release}.id AND json_extract(q.item, '$.interaction.kind') = 'extendedText')`

/** Whether release `r` of collection `c` is paid content to the learner ?1: listed to them, not theirs to practise. */
const paidSet = `NOT (${visibleQuestion('?1')})`
/**
 * The order of the practice sets on offer: by collection title, then the sets the learner can practise before the
 * collection's paid ones, by set title and slug.
 */
const setOrder = ['c.title', paidSet, 'r.title', 'r.slug']
/** The `cursor` query value of a page of practice sets (`sortCursor`). */
export const setCursor = (value: string | undefined) => sortCursor(value, setOrder.length)

/**
 * The practice sets the signed-in account can practise: the latest release of each, in collections it may open, with the
 * account's open mistakes among its questions.
 */
export class CatalogRepository extends AccountRepository {
  /**
   * A page of the sets after `cursor`, or with `slug` only that set, when the account can practise it, or sees it as its
   * collection's paid content (`paid`).
   */
  async list(cursor: SortCursor | null, slug: string | null): Promise<CatalogSetPage> {
    const after = afterCursor(setOrder, cursor)
    const paid = `${paidAccess('?1', 'c', previewItem('c', 'practice_set', 'r.slug'))} AND ${latestRelease('r')} AND ${practisedRelease('r')}`
    const { results } = await this.db.prepare(`
      SELECT r.slug, r.version, r.title, (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount,
        c.title AS collectionTitle,
        ${judgedRelease('r')} AS requiresAiGrading,
        (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id AND ${openMistake('?1', { set: 'r.slug', lecture: 'NULL', question: 'q.id' })}) AS mistakeCount,
        CASE WHEN ${visibleQuestion('?1')} THEN NULL ELSE c.paid_note END AS paidNote
      FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE (${visibleQuestion('?1')} OR (${paid})) AND ${liveAccount('?1', learningAccess('practice.read'), '?2')} AND (?3 IS NULL OR r.slug = ?3)
        AND ${after.sql}
      ORDER BY ${setOrder.join(', ')} LIMIT ${pageLimits.practiceSets + 1}
    `).bind(...await this.args(), slug, ...after.args)
      .all<Omit<CatalogSet, 'requiresAiGrading' | 'paid'> & { requiresAiGrading: number; paidNote: string | null }>()
    const { page, last } = pageOf(results, pageLimits.practiceSets)
    return {
      sets: page.map(({ paidNote, ...set }) => ({ ...set, requiresAiGrading: set.requiresAiGrading === 1, paid: paidNote === null ? null : { note: paidNote } })),
      nextCursor: last ? sortCursorOf(last.collectionTitle, last.paidNote === null ? 0 : 1, last.title, last.slug) : null,
    }
  }
}
