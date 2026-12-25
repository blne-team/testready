import { tutorSkillLimits, type TutorSkill, type TutorSkillInput } from '@testready/shared'
import { ScopedRepository } from '../access/repository'
import { allowed } from '../access/sql/rule'
import { decodeSkill } from './skill-file'

/**
 * Ways of teaching follow the Agent Skills pattern: the assistant sees each enabled skill's name and description, and loads
 * the full instructions with `use_skill` only when a request calls for it. Skills shape how it teaches; they never widen
 * what it may read.
 */

/** An organization's enabled skills, read once per run. */
export async function enabledSkills({ db, organization }: { db: D1Database; organization: string }) {
  const { results } = await db.prepare(`SELECT id, name, markdown FROM tutor_skills WHERE organization_id = ? AND enabled = 1
    ORDER BY name LIMIT ?`).bind(organization, tutorSkillLimits.enabled).all<{ id: string; name: string; markdown: string }>()
  return results.map(({ id, name, markdown }) => {
    const { description, instructions } = decodeSkill(markdown)
    return { id, name, description: description as string, instructions }
  })
}

type SkillRow = Omit<TutorSkill, 'enabled' | 'description'> & { enabled: number }
const skillFields = 's.id, s.name, s.markdown, s.enabled, s.revision, s.updated_at AS updatedAt'
const skillOf = (row: SkillRow): TutorSkill => ({ ...row, description: decodeSkill(row.markdown).description as string, enabled: row.enabled === 1 })
/** Why a skill was not saved, though it is as its editor read it. */
type SkillRefusal = 'tutor_skill_name_taken' | 'tutor_skill_limit'

/** The skills of an organization, as those who set its AI up keep them. */
export class TutorSkills extends ScopedRepository {
  async list(): Promise<TutorSkill[]> {
    const { results } = await this.prepare(`SELECT ${skillFields} FROM tutor_skills s WHERE s.organization_id = ?1 AND ${allowed('ai.config.read', '?1')} ORDER BY s.name`).all<SkillRow>()
    return results.map(skillOf)
  }

  async one(id: string) {
    const row = await this.prepare(`SELECT ${skillFields} FROM tutor_skills s WHERE s.organization_id = ?1 AND s.id = ?3 AND ${allowed('ai.config.read', '?1')}`, id).first<SkillRow>()
    return row && skillOf(row)
  }

  /** Creates a skill (`revision` null) or replaces it at the revision read, within the number enabled at once; null when it moved on. */
  async save(id: string, { name, markdown, enabled, revision }: TutorSkillInput & { name: string }): Promise<TutorSkill | SkillRefusal | null> {
    const taken = '(SELECT COUNT(*) FROM tutor_skills WHERE organization_id = ?1 AND name = ?4 AND id <> ?3)'
    const others = '(SELECT COUNT(*) FROM tutor_skills WHERE organization_id = ?1 AND enabled = 1 AND id <> ?3)'
    const fits = `${allowed('ai.config.write', '?1')} AND ${taken} = 0 AND (?6 = 0 OR ${others} < ${tutorSkillLimits.enabled})`
    const [saved, , state] = await this.db.batch([
      revision === null
        ? this.prepare(`INSERT INTO tutor_skills (organization_id, id, name, markdown, enabled, revision, updated_at) SELECT ?1, ?3, ?4, ?5, ?6, 0, ?7 WHERE ${fits} ON CONFLICT DO NOTHING RETURNING id`, id, name, markdown, Number(enabled), Date.now())
        : this.prepare(`UPDATE tutor_skills SET name = ?4, markdown = ?5, enabled = ?6, revision = revision + 1, updated_at = ?7 WHERE organization_id = ?1 AND id = ?3 AND revision = ?8 AND ${fits} RETURNING id`,
          id, name, markdown, Number(enabled), Date.now(), revision),
      this.audit({ action: 'ai.skill_saved', target: id, detail: { name, enabled } }),
      this.prepare(`SELECT ${taken} AS taken, ${others} AS others, (SELECT revision FROM tutor_skills WHERE organization_id = ?1 AND id = ?3) AS revision`, id, name),
    ])
    if (saved!.results.length) return this.one(id)
    const now = state!.results[0] as { taken: number; others: number; revision: number | null }
    if (now.revision !== revision) return null
    return now.taken ? 'tutor_skill_name_taken' : enabled && now.others >= tutorSkillLimits.enabled ? 'tutor_skill_limit' : null
  }

  async remove(id: string, revision: number) {
    const [gone] = await this.db.batch([
      this.prepare(`DELETE FROM tutor_skills WHERE organization_id = ?1 AND id = ?3 AND revision = ?4 AND ${allowed('ai.config.write', '?1')} RETURNING id`, id, revision),
      this.audit({ action: 'ai.skill_deleted', target: id, detail: null }),
    ])
    return gone!.results.length > 0
  }
}
