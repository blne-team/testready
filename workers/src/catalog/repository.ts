import type { CatalogSet } from '@testready/shared'
import { collectionAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'

/** Whether the release `alias` is the newest version of its practice set in its locale. */
export const latestRelease = (alias: string) => `${alias}.version = (SELECT MAX(newest.version) FROM catalog_releases newest
  WHERE newest.slug = ${alias}.slug AND newest.locale = ${alias}.locale)`

export const releaseColumns = `
  r.slug, r.version, r.locale, r.title,
  (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount
`

export class CatalogRepository {
  constructor(private readonly db: D1Database) {}

  async list(userId: string, sessionToken: string) {
    const { results } = await this.db.prepare(`
      SELECT ${releaseColumns}, c.title AS collectionTitle,
        EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.question_type = 'short_answer') AS requiresAiGrading
      FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE c.archived_at IS NULL AND ${collectionAccess()}
        AND ${liveAccount('?', learningAccess('practice.read'))}
        AND ${latestRelease('r')}
      ORDER BY c.title, r.title, r.locale
    `).bind(userId, userId, await digest(sessionToken)).all<Omit<CatalogSet, 'requiresAiGrading'> & { requiresAiGrading: number }>()
    return results.map(set => ({ ...set, requiresAiGrading: set.requiresAiGrading === 1 }))
  }

}
