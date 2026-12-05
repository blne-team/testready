import matter from '@11ty/gray-matter'
import { z } from 'zod'

import { tutorSkillLimits, tutorSkillName, tutorSkillNameChars, type TutorSkill, type TutorSkillInput, dayMs } from '@testready/shared'
import { liveAccount, siteStaffAccess } from '../platform/access-sql'

import { auditStatement } from '../platform/audit'
import { AccountRepository } from '../platform/request'

/**
 * Tutor skills follow the Agent Skills pattern: the agent sees each enabled skill's name and description, and loads the
 * full instructions with the `use_skill` tool only when the learner's request calls for it. Skills shape how the tutor
 * answers; they never widen what it may read, which stays limited to the turn's authorized context and tools.
 * AI configuration editors manage the skills in D1.
 */
export interface TutorSkillEntry {
  id: string
  name: string
  description: string
  instructions: string
}

function decodeSkill(markdown: string) {
  const { data, content } = matter(markdown, { language: 'yaml' })
  return { name: data.name as unknown, description: data.description as unknown, instructions: content.trim() }
}

/** A skill's `SKILL.md` in a route body, read as its name, description and instructions; the name is how the tutor calls it. */
export const skillMarkdownField = z.string().max(tutorSkillLimits.markdown).transform((markdown, context) => {
  const invalid = () => (context.addIssue({ code: 'custom', message: 'Not a valid skill' }), z.NEVER)
  let decoded: ReturnType<typeof decodeSkill>
  try {
    decoded = decodeSkill(markdown)
  } catch {
    return invalid()
  }
  const { name } = decoded
  const description = typeof decoded.description === 'string' ? decoded.description.trim() : ''
  const { instructions } = decoded
  if (typeof name !== 'string' || name.length > tutorSkillNameChars || !tutorSkillName.test(name) ||
    !description || description.length > tutorSkillLimits.description ||
    !instructions || instructions.length > tutorSkillLimits.instructions) return invalid()
  return { markdown, name, description, instructions }
})

/** The enabled skills, read once per tutor run. */
export async function enabledTutorSkills(db: D1Database) {
  const { results } = await db.prepare(`SELECT id, name, markdown FROM tutor_skills WHERE enabled = 1
    ORDER BY name LIMIT ?`).bind(tutorSkillLimits.enabled).all<{ id: string; name: string; markdown: string }>()
  return results.map(({ id, name, markdown }) => {
    const { description, instructions } = decodeSkill(markdown)
    return { id, name, description: description as string, instructions }
  })
}

/** The skill catalogue as it appears in the tutor's instructions. */
export function skillCatalog(skills: TutorSkillEntry[]) {
  return skills.map(skill => `- ${skill.name}: ${skill.description}`).join('\n')
}

const toolCalls = "json_each(r.trace, '$.toolCalls') call"
const usedSkill = "json_extract(call.value, '$.name') = 'use_skill' AND json_extract(call.value, '$.skillId') = s.id"
const skillUses = `(SELECT COUNT(*) FROM tutor_runs r, ${toolCalls} WHERE r.started_at > ?3 AND ${usedSkill})`

type SkillRow = Omit<TutorSkill, 'enabled' | 'description'> & { enabled: number }
type SkillSaveResult = 'saved' | 'conflict' | 'tutor_skill_name_taken' | 'tutor_skill_limit'

/** Skills as AI configuration readers see them, with how often the tutor used each and how many such replies were reported. */
export class TutorSkillRepository extends AccountRepository {

  async list(): Promise<TutorSkill[]> {
    const since = Date.now() - tutorSkillLimits.usageDays * dayMs
    const { results } = await this.db.prepare(`SELECT s.id, s.name, s.markdown, s.enabled, s.revision,
        s.updated_at AS updatedAt, ${skillUses} AS uses,
        (SELECT COUNT(*) FROM tutor_turns t JOIN tutor_runs r ON r.id = t.id
          WHERE t.reported_at > ?3 AND EXISTS (SELECT 1 FROM ${toolCalls} WHERE ${usedSkill})) AS reports
      FROM tutor_skills s WHERE ${liveAccount('?1', siteStaffAccess('ai.config.read'), '?2')}
      ORDER BY s.name`).bind(...await this.args(), since).all<SkillRow>()
    return results.map(row => ({ ...row, description: decodeSkill(row.markdown).description as string, enabled: row.enabled === 1 }))
  }

  /** Creates (`revision` null) or replaces a skill, checking its revision, unique name and the enabled limit; audited. */
  async save(id: string, input: TutorSkillInput & { name: string }): Promise<SkillSaveResult> {
    const access = liveAccount('?6', siteStaffAccess('ai.config.write'), '?7')
    const capacity = `(?4 = 0 OR (SELECT COUNT(*) FROM tutor_skills WHERE enabled = 1 AND id <> ?1) < ${tutorSkillLimits.enabled})`
    const uniqueName = 'NOT EXISTS (SELECT 1 FROM tutor_skills WHERE name = ?2 AND id <> ?1)'
    const write = input.revision === null
      ? `INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at, updated_by)
          SELECT ?1, ?2, ?3, ?4, 0, ?5, ?6 WHERE ?8 IS NULL AND ${access} AND ${capacity} AND ${uniqueName}
          ON CONFLICT(id) DO NOTHING`
      : `UPDATE tutor_skills SET name = ?2, markdown = ?3, enabled = ?4, revision = revision + 1,
          updated_at = ?5, updated_by = ?6 WHERE id = ?1 AND revision = ?8 AND ${access} AND ${capacity} AND ${uniqueName}`
    const { name, markdown, enabled, revision } = input
    const [actor, token] = await this.args()
    const [result] = await this.db.batch([
      this.db.prepare(write).bind(id, name, markdown, enabled ? 1 : 0, Date.now(), actor, token, revision),
      auditStatement(this.db, { actor, session: token, action: 'ai.tutor_skill_saved', target: id, detail: JSON.stringify({ name, enabled }) }),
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
