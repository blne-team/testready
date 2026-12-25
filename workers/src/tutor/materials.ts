import {
  pagedMaterialTypes, tutorCitationMarks, tutorPassageLimits, type CitationPlace, type DocumentPageRef, type MaterialReference, type TutorCitation,
  type TutorReply,
} from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { contentLanguage } from '../platform/languages'
import { materialQuery } from '../catalog/material-text'
import { verifiedQuotations } from './quotes'
import {
  citableMaterial, passageFields, passageJoin, passageSearchJoin, referenceMatch, sectionMatch, sectionRows, type CitationScope,
} from '../catalog/citations'

/**
 * Where a tutor question comes from. A learning question cites the learning's sections, or one lecture's when it is about
 * that lecture, and the learner's own materials in the learning.
 */
export type TutorSource =
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string; bankSlug: string; references: MaterialReference[] }
  | { kind: 'learning'; learningId: string; lectureId: string | null; references: MaterialReference[] }

export const tutorOperations = { search: 'ai.explain', practice: 'ai.practice_explain', learning: 'ai.learning_explain' } as const

/** A passage a reply may cite, with the section it comes from, which is the evidence it rests on. */
export type Passage = MaterialReference & {
  position: number
  title: string
  edition: string
  locator: string
  body: string
}

/** The place a source's citations are opened from, which decides access as it did when the tutor cited them. */
function citationPlace(source: TutorSource): CitationPlace {
  if (source.kind === 'search') return { kind: 'search' }
  if (source.kind === 'practice') return { kind: 'practice', attemptId: source.attemptId, questionId: source.questionId }
  return { kind: 'learning', learningId: source.learningId, lectureId: source.lectureId }
}

/**
 * What a source may cite (`CitationScope`), through the collections' audience alone: Search any material, a practice
 * question the sections its lecture cites or else the materials of its practice set, and a learning question the
 * sections the learning or lecture cites and the learner's own materials in the learning.
 */
export function tutorScope(source: TutorSource): CitationScope {
  const scope = { operation: tutorOperations[source.kind], reach: 'audience' as const, bank: null, learningId: null }
  if (source.kind === 'search') return { ...scope, references: null }
  if (source.kind === 'practice') {
    return source.references.length ? { ...scope, references: source.references } : { ...scope, references: null, bank: source.bankSlug }
  }
  return { ...scope, references: source.references, learningId: source.learningId }
}

/**
 * SQL over passage `s` of material `m`: the passage is one the scope bound from ?1 (`scopeArgs`) may cite, its section
 * among the references when the material is a collection's.
 */
const citablePassage = (scope: CitationScope) => `${citableMaterial(scope, '?3', '?4', '?5')}
  AND (m.user_id IS NOT NULL OR ?4 IS NULL OR EXISTS (SELECT 1 FROM json_each(?4) ref WHERE ${referenceMatch('ref')} AND ${sectionMatch('ref')}))`

/** The values ?1 to ?5 of `citablePassage`: the learner, their session, and the scope's bank, references and learning. */
const scopeArgs = async (c: RequestContext, scope: CitationScope) => [c.get('actor').id, await sessionDigest(c), scope.bank,
  scope.references && JSON.stringify(scope.references), scope.learningId] as const

export function uniqueVersions(versions: MaterialReference[]) {
  return [...new Map(versions.map(({ materialId, revision, sectionId }) => [`${materialId}:${revision}:${sectionId}`, { materialId, revision, sectionId }])).values()]
}

export function tutorMaterials(c: RequestContext, source: TutorSource) {
  const scope = tutorScope(source)
  const access = citablePassage(scope)
  const passages = new Map<string, Passage & { number: number }>()
  let language: ReturnType<typeof contentLanguage> | undefined

  async function available() {
    return !!await c.env.DB.prepare(`SELECT 1 FROM materials m ${passageJoin} WHERE ${access} LIMIT 1`).bind(...await scopeArgs(c, scope)).first()
  }

  function register(results: Passage[]) {
    return results.flatMap(passage => {
      const key = `${passage.materialId}:${passage.revision}:${passage.position}`
      const existing = passages.get(key)
      if (!existing && passages.size >= tutorPassageLimits.total) return []
      const found = existing ?? { ...passage, number: passages.size + 1 }
      passages.set(key, found)
      const { number, title, edition, locator, body } = found
      return [{ number, title, edition, locator, text: body }]
    })
  }

  /** The passages that best match `query`, each material's best first, from the one index of both scopes. */
  async function lookup(query: string, limit: number) {
    const terms = materialQuery(query, (await (language ??= contentLanguage(c.get('scope')))).code)
    if (!terms || passages.size >= tutorPassageLimits.total) return []
    const { results } = await c.env.DB.prepare(`SELECT ${passageFields} FROM materials m ${passageJoin} ${passageSearchJoin}
      WHERE ${access} AND material_search MATCH ?6 ORDER BY bm25(material_search), m.id, s.position LIMIT ?7`)
      .bind(...await scopeArgs(c, scope), terms, limit * tutorPassageLimits.searchCandidates).all<Passage>()
    const firstPassage = new Map<string, Passage>()
    for (const passage of results) if (!firstPassage.has(passage.materialId)) firstPassage.set(passage.materialId, passage)
    return register([...new Set([...firstPassage.values(), ...results])].slice(0, limit))
  }

  /**
   * The passages a question starts from before any search: the first passage of each cited section, in citing order, and
   * the first passage of each of the learner's own materials, taken in turn: up to `tutorPassageLimits.assigned`, of which
   * at most `assignedFocused` cited sections for a lecture or a practice question.
   */
  async function assignedPassages() {
    const focused = source.kind === 'learning' && !source.lectureId ? tutorPassageLimits.assigned : tutorPassageLimits.assignedFocused
    const { results } = await c.env.DB.prepare(`SELECT materialId, revision, position, sectionId, locator, body, title, edition FROM (SELECT ${passageFields},
        ROW_NUMBER() OVER (PARTITION BY m.user_id IS NULL ORDER BY ref.key, m.id) AS rank, m.user_id IS NULL AS cited
      FROM materials m ${passageJoin} LEFT JOIN json_each(?4) ref ON ${referenceMatch('ref')} AND ${sectionMatch('ref')}
      WHERE ${access} AND CASE WHEN m.user_id IS NULL
        THEN ref.key IS NOT NULL AND s.position = (SELECT MIN(candidate.position) FROM material_passages candidate
          WHERE candidate.material_id = m.id AND candidate.revision = m.published_revision AND candidate.section_id = s.section_id)
        ELSE s.position = 0 END)
      WHERE rank <= CASE WHEN cited THEN ?6 ELSE ?7 END ORDER BY rank, cited LIMIT ?7`)
      .bind(...await scopeArgs(c, scope), focused, tutorPassageLimits.assigned).all<Passage>()
    return register(results)
  }

  /** The sections of the passages the reply could cite: the evidence its turn rests on. */
  const versions = () => uniqueVersions([...passages.values()])

  function cite(reply: TutorReply): TutorReply {
    const candidates = new Map([...passages.values()].map(passage => [passage.number, passage]))
    const cited = new Map<number, TutorCitation>()
    // Quotations are checked against the passages they cite before the citations name their sections.
    const explanation = verifiedQuotations(reply.explanation, number => candidates.get(number)?.body).replace(tutorCitationMarks.sources, (_, raw: string) => {
      const number = Number(raw)
      const passage = candidates.get(number)
      if (!passage) return ''
      const { materialId, revision, sectionId, title, edition, locator } = passage
      cited.set(number, { number, title, edition, locator, source: { materialId, revision, sectionId, place: citationPlace(source) } })
      return tutorCitationMarks.cited(number)
    })
    const citations = [...cited.values()].sort((a, b) => a.number - b.number)
    return { ...reply, explanation, ...(citations.length ? { citations } : {}) }
  }

  const referencesUsed = () => [...passages.values()].map(({ materialId, revision, position, sectionId }) => ({ materialId, revision, position, sectionId }))
  return { available, lookup, assignedPassages, register, versions, cite, referencesUsed }
}

/**
 * The passages of one page of a material revision's original that `source` may cite, in order: what a document viewer
 * shows, for a tutor question about it: the sections whose `viewerPage` it is, as that rule says in SQL (a paged
 * original's section without a page is on its first page).
 */
export async function pagePassages(c: RequestContext, source: TutorSource, page: DocumentPageRef): Promise<Passage[]> {
  const scope = tutorScope(source)
  const { results } = await c.env.DB.prepare(`SELECT ${passageFields} FROM materials m ${passageJoin}
    JOIN ${sectionRows} ON section.material_id = m.id AND section.revision = m.published_revision AND section.id = s.section_id
    WHERE m.id = ?6 AND m.published_revision = ?7 AND ${citablePassage(scope)}
      AND CASE WHEN json_extract(m.publication, '$.file.type') IN (${pagedMaterialTypes.map(type => `'${type}'`).join(', ')})
        THEN COALESCE(section.page, 1) = ?8 ELSE section.position = ?8 - 1 END
    ORDER BY s.position LIMIT ?9`)
    .bind(...await scopeArgs(c, scope), page.materialId, page.revision, page.page, tutorPassageLimits.documentPage)
    .all<Passage>()
  return results
}
