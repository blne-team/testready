import { searchLimits, type QuestionMatch } from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { learningAccess, liveAccount } from '../platform/access-sql'

import { sessionDigest } from '../platform/identity'
import { visibleQuestion } from './repository'

export type CatalogReference = { releaseId: number; questionId: string }

/** A published question as search shows it, from `q` (the question), `r` (its release) and `c` (the collection). */
export const questionMatchFields = 'q.id, q.question_type AS type, q.stem, q.options, r.title AS setTitle, c.title AS collectionTitle, r.version, r.id AS releaseId'

/**
 * Questions the account `?1`, signed in with session digest `?2`, may find with `operation`: Search also finds those of a
 * collection's preview, and the Search tutor only those of collections whose audience includes the account.
 */
export const questionMatchAccess = (operation: 'catalog.search' | 'ai.explain') =>
  `${liveAccount('?1', learningAccess(operation), '?2')} AND ${visibleQuestion('?1', 'r', 'c', operation === 'ai.explain' ? 'audience' : 'preview')}`

export type QuestionMatchRow = Omit<QuestionMatch, 'options'> & { options: string; releaseId: number }

/** A match without its release, and the reference that finds it again. */
export function questionMatch({ releaseId, ...row }: QuestionMatchRow) {
  const match: QuestionMatch = { ...row, options: JSON.parse(row.options) as string[] }
  return { match, reference: { releaseId, questionId: row.id } satisfies CatalogReference }
}

export async function findQuestions(c: RequestContext, query: string, limit: number, operation: 'catalog.search' | 'ai.explain',
  observeReferences?: (references: CatalogReference[]) => void) {
  const actorId = c.get('actor').id
  const session = await sessionDigest(c)
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, searchLimits.catalogTerms)
  const { results } = await c.env.DB.prepare(`
    WITH published AS (
      SELECT ${questionMatchFields}, lower(q.stem || ' ' || r.title || ' ' || c.title || ' ' || q.options) AS keywords
      FROM catalog_questions q
      JOIN catalog_releases r ON r.id = q.release_id JOIN collections c ON c.id = r.collection_id
      WHERE ${questionMatchAccess(operation)}
    ), ranked AS (
      SELECT *, instr(keywords, lower(?3)) AS phrase,
        (SELECT COUNT(*) FROM json_each(?4) WHERE instr(keywords, value) > 0) AS termCount
      FROM published
    )
    SELECT id, type, stem, options, setTitle, collectionTitle, version, releaseId FROM ranked
    WHERE phrase > 0 OR termCount > 0 ORDER BY phrase > 0 DESC, termCount DESC, setTitle, id, releaseId LIMIT ?5
  `).bind(actorId, session, query, JSON.stringify(terms), limit).all<QuestionMatchRow>()
  const matches = results.map(questionMatch)
  observeReferences?.(matches.map(entry => entry.reference))
  return matches.map(entry => entry.match)
}
