import { collectionAccess, contentAccess, previewItem, type ContentReach } from '../platform/access-sql'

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
