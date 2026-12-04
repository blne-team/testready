import { tutorSkillLimits, type TutorSkill, type TutorSkillInput } from '@testready/shared'
import { liveAccount, siteStaffAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'

/**
 * Tutor skills follow the Agent Skills pattern: the agent sees each enabled skill's name and description, and loads the
 * full instructions with the `use_skill` tool only when the learner's request calls for it. Skills shape how the tutor
 * answers; they never widen what it may read, which stays limited to the turn's authorized context and tools.
 * AI configuration editors manage the skills in D1.
 */
export interface TutorSkillEntry {
  name: string
  description: string
  instructions: string
}

/** The enabled skills, read once per tutor run. */
export async function enabledTutorSkills(db: D1Database) {
  const { results } = await db.prepare(`SELECT name, description, instructions FROM tutor_skills WHERE enabled = 1
    ORDER BY name LIMIT ?`).bind(tutorSkillLimits.enabled).all<TutorSkillEntry>()
  return results
}

/** The skill catalogue as it appears in the tutor's instructions. */
export function skillCatalog(skills: TutorSkillEntry[]) {
  return skills.map(skill => `- ${skill.name}: ${skill.description}`).join('\n')
}

const dayMs = 86_400_000
const usedSkill = (trace: string) => `EXISTS (SELECT 1 FROM json_each(${trace}, '$.toolCalls') call
  WHERE json_extract(call.value, '$.name') = 'use_skill' AND json_extract(call.value, '$.skill') = s.name)`
const skillUses = (table: string) => `(SELECT COALESCE(SUM((SELECT COUNT(*) FROM json_each(r.trace, '$.toolCalls') call
  WHERE json_extract(call.value, '$.name') = 'use_skill' AND json_extract(call.value, '$.skill') = s.name)), 0)
  FROM ${table} r WHERE r.started_at > ?3)`

type SkillRow = Omit<TutorSkill, 'enabled'> & { enabled: number }
export type SkillSaveResult = 'saved' | 'conflict' | 'tutor_skill_name_taken' | 'tutor_skill_limit'

/** Skills as AI configuration readers see them, with how often the tutor used each and how many such replies were reported. */
export class TutorSkillRepository {
  constructor(private readonly db: D1Database, private readonly actorId: string, private readonly session: string) {}

  private async args() {
    return [this.actorId, await digest(this.session)] as const
  }

  async list(): Promise<TutorSkill[]> {
    const since = Date.now() - tutorSkillLimits.usageDays * dayMs
    const { results } = await this.db.prepare(`SELECT s.id, s.name, s.description, s.instructions, s.enabled, s.revision,
        s.updated_at AS updatedAt, ${skillUses('tutor_runs')} + ${skillUses('practice_tutor_runs')} AS uses,
        (SELECT COUNT(*) FROM practice_tutor_turns t JOIN practice_tutor_runs r ON r.id = t.id
          WHERE t.reported_at > ?3 AND ${usedSkill('r.trace')}) AS reports
      FROM tutor_skills s WHERE ${liveAccount('?1', siteStaffAccess('ai.config.read'), '?2')}
      ORDER BY s.name`).bind(...await this.args(), since).all<SkillRow>()
    return results.map(row => ({ ...row, enabled: row.enabled === 1 }))
  }

  /** Creates (`revision` null) or replaces a skill, checking its revision, unique name and the enabled limit; audited. */
  async save(id: string, input: TutorSkillInput): Promise<SkillSaveResult> {
    const access = liveAccount('?7', siteStaffAccess('ai.config.write'), '?8')
    const capacity = `(?5 = 0 OR (SELECT COUNT(*) FROM tutor_skills WHERE enabled = 1 AND id <> ?1) < ${tutorSkillLimits.enabled})`
    const uniqueName = 'NOT EXISTS (SELECT 1 FROM tutor_skills WHERE name = ?2 AND id <> ?1)'
    const write = input.revision === null
      ? `INSERT INTO tutor_skills (id, name, description, instructions, enabled, revision, updated_at, updated_by)
          SELECT ?1, ?2, ?3, ?4, ?5, 0, ?6, ?7 WHERE ?9 IS NULL AND ${access} AND ${capacity} AND ${uniqueName}
          ON CONFLICT(id) DO NOTHING`
      : `UPDATE tutor_skills SET name = ?2, description = ?3, instructions = ?4, enabled = ?5, revision = revision + 1,
          updated_at = ?6, updated_by = ?7 WHERE id = ?1 AND revision = ?9 AND ${access} AND ${capacity} AND ${uniqueName}`
    const { name, description, instructions, enabled, revision } = input
    const [actor, token] = await this.args()
    const [result] = await this.db.batch([
      this.db.prepare(write).bind(id, name, description, instructions, enabled ? 1 : 0, Date.now(), actor, token, revision),
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'ai.tutor_skill_saved', ?, ?, ? WHERE changes() = 1`)
        .bind(actor, id, JSON.stringify({ name, enabled }), Date.now()),
    ])
    if (result!.meta.changes === 1) return 'saved'
    const state = await this.db.prepare(`SELECT
        EXISTS (SELECT 1 FROM tutor_skills WHERE name = ?2 AND id <> ?1) AS taken,
        ?3 = 1 AND (SELECT COUNT(*) FROM tutor_skills WHERE enabled = 1 AND id <> ?1) >= ?4 AS full,
        (SELECT revision FROM tutor_skills WHERE id = ?1) AS current`)
      .bind(id, name, enabled ? 1 : 0, tutorSkillLimits.enabled).first<{ taken: number; full: number; current: number | null }>()
    const current = state?.current ?? null
    if (current !== revision) return 'conflict'
    if (state?.taken) return 'tutor_skill_name_taken'
    if (state?.full) return 'tutor_skill_limit'
    return 'conflict'
  }
}
