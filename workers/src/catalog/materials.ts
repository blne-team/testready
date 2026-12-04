import type { LearningOperation, LessonReference } from '@testready/shared'
import { collectionAccess, learningAccess, liveAccount } from '../platform/access-sql'

/** Published study materials with their collection, aliased `m` and `c`. */
export const publicationFrom = 'FROM study_materials m JOIN collections c ON c.id = m.collection_id'
/** The searchable passages `s` of the material's published revision. */
export const passageJoin = 'JOIN study_material_passages s ON s.material_id = m.id AND s.revision = m.published_revision'
/** Full-text search over the passages `s`; add `study_material_search MATCH ?` and rank by `bm25(study_material_search)`. */
export const passageSearchJoin = 'JOIN study_material_search ON study_material_search.rowid = s.rowid'
/** Full-text search over notebook passages `s`; add `personal_learning_search MATCH ?` and rank by `bm25(personal_learning_search)`. */
export const personalPassageSearchJoin = 'JOIN personal_learning_search ON personal_learning_search.rowid = s.rowid'
export const published = 'm.published_revision IS NOT NULL AND c.archived_at IS NULL'
export const referenceMatch = (table: string) => `json_extract(${table}.value, '$.materialId') = m.id
  AND json_extract(${table}.value, '$.revision') = m.published_revision`
export const sectionMatch = (table: string) => `json_extract(${table}.value, '$.sectionId') = s.section_id`
export const passageFields = `m.id, m.published_revision AS revision, s.position, s.section_id AS sectionId, s.locator, s.body,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition`

export interface CitedPassage {
  id: string
  revision: number
  position: number
  sectionId: string
  title: string
  edition: string
  locator: string
  body: string
  sourceUrl: string
  locale: string
}

export interface CitationScope {
  /** The learner operation of the tutor that cited the passage. */
  operation: LearningOperation
  /** The sections the citing lesson, space or notebook may cite; null when any readable material may be cited. */
  references: LessonReference[] | null
  /** The practice bank the material must support when no lesson references apply. */
  bank: string | null
}

/** One passage of a published material revision, when the learner can still read it within the citing scope. */
export function citedPassage(db: D1Database, actor: string, sessionDigest: string, scope: CitationScope,
  passage: Pick<CitedPassage, 'id' | 'revision' | 'position'>) {
  return db.prepare(`SELECT ${passageFields}, json_extract(m.publication, '$.sourceUrl') AS sourceUrl,
    json_extract(m.publication, '$.locale') AS locale ${publicationFrom} ${passageJoin}
    WHERE ${published} AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess(scope.operation), '?2')}
      AND m.id = ?3 AND m.published_revision = ?4 AND s.position = ?5
      AND (?6 IS NULL OR EXISTS (SELECT 1 FROM json_each(?6) ref WHERE ${referenceMatch('ref')} AND ${sectionMatch('ref')}))
      AND (?7 IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.bankSlugs') bank WHERE bank.value = ?7))`)
    .bind(actor, sessionDigest, passage.id, passage.revision, passage.position,
      scope.references ? JSON.stringify(scope.references) : null, scope.bank)
    .first<CitedPassage>()
}

/** Replaces a material's searchable passages within a batch, when `condition` (with its bound `args`) holds. */
export function replaceMaterialPassages(db: D1Database, material: string, revision: number | null,
  passages: { sectionId: string; locator: string; body: string; terms: string }[], condition: string, args: unknown[]) {
  return [
    db.prepare(`DELETE FROM study_material_passages WHERE material_id = ? AND ${condition}`).bind(material, ...args),
    ...(revision === null ? [] : [db.prepare(`INSERT INTO study_material_passages (material_id, revision, position, section_id, locator, body, terms)
      SELECT ?, ?, passage.key, json_extract(passage.value, '$.sectionId'), json_extract(passage.value, '$.locator'),
        json_extract(passage.value, '$.body'), json_extract(passage.value, '$.terms')
      FROM json_each(?) passage WHERE ${condition}`).bind(material, revision, JSON.stringify(passages), ...args)]),
  ]
}
