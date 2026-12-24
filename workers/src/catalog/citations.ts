import type { LearningOperation, MaterialReference, MaterialTextFormat } from '@testready/shared'
import { learningAccess, liveAccount, materialAccess, type ContentReach } from '../platform/access-sql'

/**
 * How a material's publication is searched and cited: its searchable passages, its sections by reference, and the one
 * citation rule (`citableMaterial`).
 */

/** The publication's searchable passages `s` of material `m`. */
export const passageJoin = 'JOIN material_passages s ON s.material_id = m.id AND s.revision = m.published_revision'
/** Full-text search over the passages `s`; add `material_search MATCH ?` and rank by `bm25(material_search)`. */
export const passageSearchJoin = 'JOIN material_search ON material_search.rowid = s.rowid'
/** The fields of a passage `s` of material `m` as the tutor reads and cites it. */
export const passageFields = `m.id AS materialId, m.published_revision AS revision, s.position, s.section_id AS sectionId, s.locator, s.body,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition`
/** The rows of material sections, as `section`, which `referencedSection` picks. */
export const sectionRows = 'material_sections section'
/** The `section` row (`sectionRows`) of material `m`'s publication that a reference (a `json_each` row `ref`) names, at its revision. */
export const referencedSection = (ref: string) => `m.id = json_extract(${ref}.value, '$.materialId')
  AND m.published_revision = json_extract(${ref}.value, '$.revision')
  AND section.organization_id = m.organization_id AND section.material_id = m.id AND section.revision = m.published_revision AND section.id = json_extract(${ref}.value, '$.sectionId')`
/** A reference (a `json_each` row `ref`) names material `m` at its published revision. */
export const referenceMatch = (ref: string) => `json_extract(${ref}.value, '$.materialId') = m.id
  AND json_extract(${ref}.value, '$.revision') = m.published_revision`
/** A reference (a `json_each` row `ref`) names the passage `s`'s section. */
export const sectionMatch = (ref: string) => `json_extract(${ref}.value, '$.sectionId') = s.section_id`

/**
 * Where a citation may come from, which decides what it may cite. `operation` is the learner operation the citing place
 * needs, reaching collections through `reach`. A collection material is cited only at a section of `references` (null
 * admits any section), and when no references apply, only when it supports practice set `bank` (null for any); a
 * learner's own material only in learning `learningId` (null admits none).
 */
export interface CitationScope {
  operation: LearningOperation
  reach: ContentReach
  references: MaterialReference[] | null
  bank: string | null
  learningId: string | null
}

/**
 * SQL: the publication of material `m` is one the learner ?1, signed in with session ?2, may cite within a scope whose
 * bank, references and learning are bound as `bank`, `references` (a JSON array; null for any) and `learning`: every
 * reader of citations applies this one rule, the tutor that cites and the citation route that opens them.
 */
export const citableMaterial = (scope: Pick<CitationScope, 'operation' | 'reach'>, bank: string, references: string, learning: string) =>
  `m.published_revision IS NOT NULL AND ${liveAccount('?1', learningAccess(scope.operation), '?2')}
  AND ${materialAccess('m', '?1', scope.reach, learning)}
  AND (m.user_id IS NOT NULL OR ((${references} IS NULL OR EXISTS (SELECT 1 FROM json_each(${references}) ref WHERE ${referenceMatch('ref')}))
    AND (${bank} IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.practiceSetIds') bank WHERE bank.value = ${bank}))))`

/** The section a citation names, with its material's details, as `POST /tools/citations` answers it. */
export interface CitedRow {
  title: string
  edition: string
  locator: string
  text: string
  format: MaterialTextFormat
  sourceUrl: string
  own: number
}

/** The cited section `reference`, when the learner may still read it within the citing `scope`. */
export function citedSection(db: D1Database, actor: string, sessionDigest: string, scope: CitationScope, reference: MaterialReference) {
  return db.prepare(`SELECT json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
      json_extract(m.publication, '$.sourceUrl') AS sourceUrl, section.locator, section.text, section.format, m.user_id IS NOT NULL AS own
    FROM json_each(?3) ref JOIN materials m JOIN ${sectionRows} ON ${referencedSection('ref')}
    WHERE ${citableMaterial(scope, '?4', '?5', '?6')}
      AND (?5 IS NULL OR m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(?5) cited WHERE ${referencedSection('cited')}))`)
    .bind(actor, sessionDigest, JSON.stringify([reference]), scope.bank, scope.references ? JSON.stringify(scope.references) : null, scope.learningId)
    .first<CitedRow>()
}
