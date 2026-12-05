import type { CatalogSet } from '@testready/shared'
import { collectionAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { AccountRepository } from '../platform/request'

/** Whether the release `alias` is the newest version of its practice set. */
export const latestRelease = (alias: string) => `${alias}.version = (SELECT MAX(newest.version) FROM catalog_releases newest
  WHERE newest.slug = ${alias}.slug)`

/**
 * SQL that admits a question of `release` in `collection` as published to `account`: the latest release of a live
 * collection the account may open. Callers also check that the account may use the feature that shows it.
 */
export const visibleQuestion = (account: string, release = 'r', collection = 'c') =>
  `${collection}.archived_at IS NULL AND ${collectionAccess(account, collection)} AND ${latestRelease(release)}`

/** The practice sets the signed-in account can practise: the latest release of each, in collections it may open. */
export class CatalogRepository extends AccountRepository {
  async list(): Promise<CatalogSet[]> {
    const { results } = await this.db.prepare(`
      SELECT r.slug, r.version, r.title, (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount,
        c.title AS collectionTitle,
        EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.question_type = 'short_answer') AS requiresAiGrading
      FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE ${visibleQuestion('?1')} AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}
      ORDER BY c.title, r.title, r.slug
    `).bind(...await this.args()).all<Omit<CatalogSet, 'requiresAiGrading'> & { requiresAiGrading: number }>()
    return results.map(set => ({ ...set, requiresAiGrading: set.requiresAiGrading === 1 }))
  }
}
