import type { CatalogSet } from '../../../packages/shared/src/saas'
import { collectionAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'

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
        AND r.version = (SELECT MAX(version) FROM catalog_releases WHERE slug = r.slug AND locale = r.locale)
      ORDER BY c.title, r.title, r.locale
    `).bind(userId, userId, await digest(sessionToken)).all<Omit<CatalogSet, 'requiresAiGrading'> & { requiresAiGrading: number }>()
    return results.map(({ requiresAiGrading, ...set }) => ({ ...set, ...(requiresAiGrading ? { requiresAiGrading: true } : {}) }))
  }

}
