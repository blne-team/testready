import type { MaterialReference, TutorCitation, TutorReply } from '@testready/shared'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'

import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { contentLanguage } from '../platform/site-languages'
import { materialQuery } from '../catalog/material-text'
import { verifiedQuotations } from './quotes'
import {
  passageFields, passageJoin, passageSearchJoin, learnerPassageSearchJoin, publicationFrom, published, referenceMatch, sectionMatch,
} from '../catalog/materials'

/**
 * Where a tutor question comes from. A learning question cites the learning's sections, or one lecture's when it is about
 * that lecture, and the learner's own materials in the learning that `ownMaterialIds` selects.
 */
export type TutorSource =
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string; bankSlug: string; references: MaterialReference[] }
  | { kind: 'learning'; learningId: string; lectureId: string | null; ownMaterialIds: string[]; references: MaterialReference[] }

export const tutorOperations = { search: 'ai.explain', practice: 'ai.practice_explain', learning: 'ai.learning_explain' } as const

/** A material version a reply depends on: a published revision's section, or (`ownMaterial`) a learner's own material. */
export interface MaterialVersion {
  id: string
  revision: number
  ownMaterial?: true
  sectionId?: string
}

export type Passage = MaterialVersion & {
  position: number
  sectionId: string
  title: string
  edition: string
  locator: string
  body: string
}

export type TutorMediaPassage = Passage & { href: string; media: NonNullable<TutorCitation['media']> }

/**
 * Passages a question may bring. A reply cites at most `total`. A search ranks `searchCandidates` times as many as it
 * returns, so each material's best passage can come first. A question starts with up to `assigned` passages: as many from
 * the cited sections of a whole learning, `assignedFocused` from a lecture's or a practice question's, and as many from
 * the learner's own materials. A slides page a learner asks about brings at most `slide` of its passages.
 */
const passageLimits = { total: 8, searchCandidates: 3, assigned: 4, assignedFocused: 2, slide: 3 } as const
const bankMatch = "(?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.bankSlugs') bank WHERE bank.value = ?3))"

function citationScope(source: TutorSource) {
  if (source.kind === 'search') return ''
  const scope = new URLSearchParams({ scope: source.kind, id: source.kind === 'practice' ? source.attemptId : source.learningId })
  if (source.kind === 'practice') scope.set('question', source.questionId)
  if (source.kind === 'learning' && source.lectureId) scope.set('lecture', source.lectureId)
  return `?${scope}`
}

function weave<T>(first: T[], second: T[]) {
  return Array.from({ length: Math.max(first.length, second.length) }, (_, i) => [...first.slice(i, i + 1), ...second.slice(i, i + 1)]).flat()
}

export function uniqueVersions(versions: MaterialVersion[]) {
  return [...new Map(versions.map(version => [JSON.stringify(version), version])).values()]
}

export function tutorMaterials(c: RequestContext, source: TutorSource) {
  const operation = tutorOperations[source.kind]
  const references = source.kind === 'search' ? [] : source.references
  const learning = source.kind === 'learning' ? source : undefined
  const scoped = !!learning || references.length > 0
  const matchesReference = scoped ? `EXISTS (SELECT 1 FROM json_each(?4) ref WHERE ${referenceMatch('ref')})` : '(?4 IS NOT NULL)'
  const matchesSection = scoped ? `AND EXISTS (SELECT 1 FROM json_each(?4) ref WHERE ${referenceMatch('ref')} AND ${sectionMatch('ref')})` : ''
  const access = `${published} AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess(operation), '?2')} AND ${bankMatch} AND ${matchesReference}`
  const actor = c.get('actor').id
  const session = sessionDigest(c)
  const bankSlug = !scoped && source.kind === 'practice' ? source.bankSlug : null
  const passages = new Map<string, (Passage | TutorMediaPassage) & { number: number }>()
  const argumentsForSource = async () => [actor, await session, bankSlug, JSON.stringify(references)] as const
  let language: ReturnType<typeof contentLanguage> | undefined

  const ownFrom = 'FROM learner_materials m'
  const ownJoin = 'JOIN learner_material_passages s ON s.material_id = m.id'
  const ownAccess = `m.user_id = ?1 AND ${liveAccount('?1', learningAccess('ai.learning_explain'), '?2')}
    AND m.learning_id = ?3 AND m.id IN (SELECT value FROM json_each(?4))`
  const ownFields = `m.id, 0 AS revision, s.position, s.section_id AS sectionId, s.locator, s.body, m.title, '' AS edition`
  const ownPassages = (results: Passage[]) => results.map(passage => ({ ...passage, ownMaterial: true as const }))
  const ownArgs = async (ids = learning!.ownMaterialIds) => [actor, await session, learning!.learningId, JSON.stringify(ids)] as const

  async function available() {
    if (learning?.ownMaterialIds.length && await c.env.DB.prepare(`SELECT 1 ${ownFrom} WHERE ${ownAccess} LIMIT 1`)
      .bind(...await ownArgs()).first()) return true
    if (learning && !references.length) return false
    return !!await c.env.DB.prepare(`SELECT 1 ${publicationFrom} WHERE ${access} LIMIT 1`)
      .bind(...await argumentsForSource()).first()
  }

  function register(results: (Passage | TutorMediaPassage)[]) {
    return results.flatMap(passage => {
      const key = JSON.stringify([!!passage.ownMaterial, passage.id, passage.revision, passage.position])
      const existing = passages.get(key)
      if (!existing && passages.size >= passageLimits.total) return []
      const found = existing ?? { ...passage, number: passages.size + 1 }
      passages.set(key, found)
      const { number, title, edition, locator, body } = found
      return [{ number, title, edition, locator, text: body,
        ...('media' in found && { kind: 'lecture_recording', timeMs: found.media.timeMs }) }]
    })
  }

  async function lookup(query: string, limit: number) {
    const terms = materialQuery(query, (await (language ??= contentLanguage(c.env.DB))).code)
    if (!terms || passages.size >= passageLimits.total) return []
    const [publishedResults, privateResults] = await Promise.all([
      learning && !references.length ? [] : c.env.DB.prepare(`SELECT ${passageFields} ${publicationFrom} ${passageJoin} ${passageSearchJoin}
        WHERE ${access} ${matchesSection} AND study_material_search MATCH ?5
        ORDER BY bm25(study_material_search), m.id, s.position
        LIMIT ?6`).bind(...await argumentsForSource(), terms, limit * passageLimits.searchCandidates).all<Passage>().then(result => result.results),
      learning?.ownMaterialIds.length ? c.env.DB.prepare(`SELECT ${ownFields} ${ownFrom} ${ownJoin} ${learnerPassageSearchJoin}
        WHERE ${ownAccess} AND learner_material_search MATCH ?5
        ORDER BY bm25(learner_material_search), m.id, s.position LIMIT ?6`)
        .bind(...await ownArgs(), terms, limit * passageLimits.searchCandidates).all<Passage>().then(result => ownPassages(result.results)) : [],
    ])
    const results = weave(privateResults, publishedResults)
    const firstPassage = new Map<string, Passage>()
    for (const passage of results) {
      const key = `${!!passage.ownMaterial}:${passage.id}`
      if (!firstPassage.has(key)) firstPassage.set(key, passage)
    }
    return register([...new Set([...firstPassage.values(), ...results])].slice(0, limit))
  }

  async function assignedPassages() {
    const [publishedResults, privateResults] = await Promise.all([
      references.length ? c.env.DB.prepare(`SELECT ${passageFields} ${publicationFrom} ${passageJoin}
        JOIN json_each(?4) ref ON ${referenceMatch('ref')} AND ${sectionMatch('ref')}
        WHERE ${access} AND s.position = (SELECT MIN(candidate.position) FROM study_material_passages candidate
          WHERE candidate.material_id = m.id AND candidate.revision = m.published_revision AND candidate.section_id = s.section_id)
        ORDER BY ref.key LIMIT ?5`).bind(...await argumentsForSource(), learning && !learning.lectureId ? passageLimits.assigned : passageLimits.assignedFocused)
        .all<Passage>().then(result => result.results) : [],
      learning?.ownMaterialIds.length ? c.env.DB.prepare(`SELECT ${ownFields} ${ownFrom} ${ownJoin}
        WHERE ${ownAccess} AND s.position = 0 ORDER BY m.id LIMIT ?5`)
        .bind(...await ownArgs(), passageLimits.assigned).all<Passage>().then(result => ownPassages(result.results)) : [],
    ])
    return register(weave(privateResults, publishedResults).slice(0, passageLimits.assigned))
  }

  function versions() {
    // Media cues are authorized by the same lecture revision already used by tutor history and canvas output.
    return uniqueVersions([...passages.values()].filter(passage => !('media' in passage)).map(({ id, revision, sectionId, ownMaterial }) => ({
      id, revision, sectionId, ...(ownMaterial && { ownMaterial }),
    })))
  }

  async function stillAccessible(earlier: MaterialVersion[] = []) {
    const unique = uniqueVersions([...earlier, ...versions()])
    if (!unique.length) return true
    if (learning && unique.some(version => version.ownMaterial ? !learning.ownMaterialIds.includes(version.id) :
      !references.some(ref => ref.materialId === version.id && ref.revision === version.revision && ref.sectionId === version.sectionId))) return false
    const published = uniqueVersions(unique.filter(version => !version.ownMaterial).map(({ id, revision }) => ({ id, revision })))
    const ownMaterials = [...new Set(unique.filter(version => version.ownMaterial).map(version => version.id))]
    const [publishedCount, privateCount] = await Promise.all([
      published.length ? c.env.DB.prepare(`SELECT COUNT(*) AS count ${publicationFrom}
        JOIN json_each(?5) v ON m.id = json_extract(v.value, '$.id') AND m.published_revision = json_extract(v.value, '$.revision')
        WHERE ${access}`).bind(...await argumentsForSource(), JSON.stringify(published)).first<number>('count') : 0,
      learning && ownMaterials.length ? c.env.DB.prepare(`SELECT COUNT(*) AS count ${ownFrom} WHERE ${ownAccess}`)
        .bind(...await ownArgs(ownMaterials)).first<number>('count') : 0,
    ])
    return publishedCount === published.length && privateCount === ownMaterials.length
  }

  function cite(reply: TutorReply): TutorReply {
    const candidates = new Map([...passages.values()].map(passage => [passage.number, passage]))
    const cited = new Map<number, TutorCitation>()
    // Quotations are checked against the passages they cite before the citations become links.
    const explanation = verifiedQuotations(reply.explanation, number => candidates.get(number)?.body).replace(/\[\[source:(\d+)\]\]/gi, (_, raw: string) => {
      const number = Number(raw)
      const passage = candidates.get(number)
      if (!passage) return ''
      const { id, revision, position, title, edition, locator } = passage
      const href = 'media' in passage ? passage.href : passage.ownMaterial && learning ? `/api/v1/learning/learnings/${learning.learningId}/materials/${id}/passages/${position}`
        : `/api/v1/tools/materials/${id}/${revision}/${position}${citationScope(source)}`
      cited.set(number, { number, title, edition, locator, href, ...('media' in passage && { media: passage.media }) })
      return `[${number}]`
    })
    const citations = [...cited.values()].sort((a, b) => a.number - b.number)
    return { ...reply, explanation, ...(citations.length ? { citations } : {}) }
  }

  const referencesUsed = () => [...passages.values()].map(({ id, revision, position, sectionId }) => ({ id, revision, position, sectionId }))
  return { available, lookup, assignedPassages, register, versions, stillAccessible, cite, referencesUsed }
}

/**
 * The passages of one page of a published material revision's document, in order, from the sections `sectionIds` names:
 * what a slides player shows, for a tutor question about that page. Callers pass sections the conversation may cite.
 */
export async function pagePassages(db: D1Database, page: { materialId: string; revision: number; page: number }, sectionIds: string[]): Promise<Passage[]> {
  const { results } = await db.prepare(`SELECT ${passageFields} ${publicationFrom} ${passageJoin}
    JOIN json_each(m.publication, '$.sections') section ON json_extract(section.value, '$.id') = s.section_id
    WHERE m.id = ?1 AND m.published_revision = ?2 AND json_extract(section.value, '$.page') = ?3
      AND s.section_id IN (SELECT value FROM json_each(?4)) AND ${published}
    ORDER BY s.position LIMIT ?5`).bind(page.materialId, page.revision, page.page, JSON.stringify(sectionIds), passageLimits.slide).all<Passage>()
  return results
}
