import { searchLimits, type ItemView, type QuestionMatch } from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { sessionDigest } from '../platform/identity'
import { contentLanguage } from '../platform/languages'
import { searchQuery } from './material-text'
import { visibleQuestion } from './repository'

export type CatalogReference = { releaseId: number; questionId: string }

/** A published question as search shows it, from `q` (the question), `r` (its release) and `c` (the collection). */
const questionMatchFields = 'q.id, q.item, r.title AS setTitle, c.title AS collectionTitle, r.version, r.id AS releaseId'

/**
 * Questions the account `?1`, signed in with session digest `?2`, may find with `operation`: Search also finds those of a
 * collection's preview, and the Search tutor only those of collections whose audience includes the account.
 */
const questionMatchAccess = (operation: 'catalog.search' | 'ai.explain') =>
  `${liveAccount('?1', learningAccess(operation), '?2')} AND ${visibleQuestion('?1', 'r', 'c', operation === 'ai.explain' ? 'audience' : 'preview')}`

type QuestionMatchRow = Omit<QuestionMatch, 'item'> & { item: string; releaseId: number }

/** A match without its release, and the reference that finds it again. */
function questionMatch({ releaseId, ...row }: QuestionMatchRow) {
  const match: QuestionMatch = { ...row, item: JSON.parse(row.item) as ItemView }
  return { match, reference: { releaseId, questionId: row.id } satisfies CatalogReference }
}

/**
 * The published questions the account may find with `operation` that match `query`, at most `limit`, best first: the full-text
 * index of their terms (`catalog_question_search`), ranked by bm25, as material search ranks passages.
 */
export async function findQuestions(c: RequestContext, query: string, limit: number, operation: 'catalog.search' | 'ai.explain',
  observeReferences?: (references: CatalogReference[]) => void) {
  const terms = searchQuery(query, (await contentLanguage(c.get('scope'))).code, searchLimits.catalogTerms)
  const { results } = terms ? await c.env.DB.prepare(`
    SELECT ${questionMatchFields} FROM catalog_question_search
    JOIN catalog_questions q ON q.rowid = catalog_question_search.rowid
    JOIN catalog_releases r ON r.id = q.release_id JOIN collections c ON c.id = r.collection_id
    WHERE catalog_question_search MATCH ?3 AND ${questionMatchAccess(operation)}
    ORDER BY bm25(catalog_question_search), r.title, q.id, r.id LIMIT ?4
  `).bind(c.get('actor').id, await sessionDigest(c), terms, limit).all<QuestionMatchRow>() : { results: [] }
  const matches = results.map(questionMatch)
  observeReferences?.(matches.map(entry => entry.reference))
  return matches.map(entry => entry.match)
}
