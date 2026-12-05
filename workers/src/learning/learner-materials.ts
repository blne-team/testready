import { learningLimits, type LearnerMaterial, type LearnerMaterialSummary, type StudyMaterialInput } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import type { RequestContext } from '../platform/http'
import { readableLearning } from '../platform/learning-visibility'
import { materialPassages } from '../catalog/material-text'
import { boardLearning } from './boards'
import { AccountRepository } from '../platform/request'

const fromMaterial = 'FROM learner_materials s JOIN learnings g ON g.id = s.learning_id JOIN collections c ON c.id = g.collection_id'
/** Learner material `s` in learning ?3 that the learner ?1 added and may still use for `operation`. */
const ownMaterial = (operation: 'learning.boards' | 'ai.learning_explain' = 'learning.boards') =>
  `s.user_id = ?1 AND g.id = ?3 AND ${readableLearning()} AND ${liveAccount('?1', learningAccess(operation), '?2')}`
/** The learner ?1 keeps fewer materials in learning `g` than they may (?4). */
const belowLimit = '(SELECT COUNT(*) FROM learner_materials WHERE user_id = ?1 AND learning_id = g.id) < ?4'

/** Materials a learner adds to a learning for their own study, searchable by the tutor in that learning only. */
export class LearnerMaterialRepository extends AccountRepository {
  constructor(c: RequestContext, private readonly learningId: string) {
    super(c)
  }

  private async scope() { return [...await this.args(), this.learningId, learningLimits.materials] as const }

  /** Adds a material with its searchable passages; a replay of the same id changes nothing. A material never changes. */
  async add(id: string, material: Pick<StudyMaterialInput, 'title' | 'sections'>) {
    const args = [...await this.scope(), id] as const
    const [added] = await this.db.batch([
      this.db.prepare(`INSERT INTO learner_materials (id, user_id, learning_id, title, sections)
        SELECT ?5, ?1, g.id, ?6, ?7 FROM (${boardLearning}) g WHERE ${belowLimit}
        ON CONFLICT DO NOTHING`).bind(...args, material.title, JSON.stringify(material.sections)),
      this.db.prepare(`INSERT INTO learner_material_passages (material_id, position, section_id, locator, body, terms)
        SELECT s.id, passage.key, json_extract(passage.value, '$.sectionId'), json_extract(passage.value, '$.locator'),
          json_extract(passage.value, '$.body'), json_extract(passage.value, '$.terms')
        ${fromMaterial}, json_each(?6) passage
        WHERE s.id = ?5 AND ${ownMaterial()} AND NOT EXISTS (SELECT 1 FROM learner_material_passages WHERE material_id = s.id)`)
        .bind(...args, JSON.stringify(materialPassages(material))),
    ])
    return added.meta.changes === 1
  }

  /** The material as the learning's overview lists it. */
  async summary(id: string) {
    const row = await this.db.prepare(`SELECT s.id, s.title, (SELECT json_group_array(json_extract(section.value, '$.locator') ORDER BY section.key)
      FROM json_each(s.sections) section) AS locators ${fromMaterial} WHERE s.id = ?5 AND ${ownMaterial()}`)
      .bind(...await this.scope(), id).first<Omit<LearnerMaterialSummary, 'locators'> & { locators: string }>()
    return row && { ...row, locators: JSON.parse(row.locators) as string[] }
  }

  /** Whether the learner may add no more materials to the learning. */
  async atLimit() {
    return !!await this.db.prepare(`${boardLearning.replace('SELECT g.id', 'SELECT 1')} AND NOT ${belowLimit}`).bind(...await this.scope()).first()
  }

  async remove(id: string) {
    const row = await this.db.prepare(`DELETE FROM learner_materials WHERE id IN (SELECT s.id ${fromMaterial} WHERE s.id = ?5 AND ${ownMaterial()})
      RETURNING id`).bind(...await this.scope(), id).first()
    return !!row
  }

  async read(id: string): Promise<LearnerMaterial | null> {
    const row = await this.db.prepare(`SELECT s.id, s.title, (SELECT json_group_array(json_object('locator', json_extract(part.value, '$.locator'),
        'text', json_extract(part.value, '$.text')) ORDER BY part.key) FROM json_each(s.sections) part) AS sections
      ${fromMaterial} WHERE s.id = ?5 AND ${ownMaterial()}`)
      .bind(...await this.scope(), id).first<Omit<LearnerMaterial, 'sections'> & { sections: string }>()
    return row && { ...row, sections: JSON.parse(row.sections) }
  }

  /** The learner's materials in the learning, for the tutor's source choices. */
  async list() {
    const { results } = await this.db.prepare(`SELECT s.id, s.title ${fromMaterial} WHERE ${ownMaterial('ai.learning_explain')} ORDER BY s.id`)
      .bind(...await this.args(), this.learningId).all<{ id: string; title: string }>()
    return results
  }

  /** A passage the tutor cited from one of the learner's materials. */
  async citedPassage(id: string, position: number) {
    return this.db.prepare(`SELECT s.title, passage.locator, passage.body ${fromMaterial}
      JOIN learner_material_passages passage ON passage.material_id = s.id
      WHERE s.id = ?5 AND passage.position = ?6 AND ${ownMaterial('ai.learning_explain')}`)
      .bind(...await this.scope(), id, position).first<{ title: string; locator: string; body: string }>()
  }
}
