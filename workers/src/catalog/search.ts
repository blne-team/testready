import { searchLimits, type QuestionMatch } from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { learningAccess, liveAccount } from '../platform/access-sql'

import { sessionDigest } from '../platform/identity'
import { visibleQuestion } from './repository'

export type CatalogReference = { releaseId: number; questionId: string }

export async function findQuestions(c: RequestContext, query: string, limit: number, operation: 'catalog.search' | 'ai.explain',
  observeReferences?: (references: CatalogReference[]) => void) {
  const actorId = c.get('actor').id
  const session = await sessionDigest(c)
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, searchLimits.catalogTerms)
  const { results } = await c.env.DB.prepare(`
    WITH published AS (
      SELECT q.id, q.question_type AS type, q.stem, q.options, r.id AS releaseId,
        r.title AS setTitle, c.title AS collectionTitle, r.version,
        lower(q.stem || ' ' || r.title || ' ' || c.title || ' ' || q.options) AS keywords
      FROM catalog_questions q
      JOIN catalog_releases r ON r.id = q.release_id JOIN collections c ON c.id = r.collection_id
      WHERE ${liveAccount('?1', learningAccess(operation))} AND ${visibleQuestion('?1')}
    ), ranked AS (
      SELECT *, instr(keywords, lower(?3)) AS phrase,
        (SELECT COUNT(*) FROM json_each(?4) WHERE instr(keywords, value) > 0) AS termCount
      FROM published
    )
    SELECT id, type, stem, options, setTitle, collectionTitle, version, releaseId FROM ranked
    WHERE phrase > 0 OR termCount > 0 ORDER BY phrase > 0 DESC, termCount DESC, setTitle, id, releaseId LIMIT ?5
  `).bind(actorId, session, query, JSON.stringify(terms), limit)
    .all<Omit<QuestionMatch, 'options'> & { options: string; releaseId: number }>()
  observeReferences?.(results.map(({ id, releaseId }) => ({ releaseId, questionId: id })))
  return results.map(({ releaseId: _releaseId, ...row }) => ({ ...row, options: JSON.parse(row.options) as string[] }))
}
