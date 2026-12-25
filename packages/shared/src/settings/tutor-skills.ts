import { textBodyBytes } from '../base/limits.ts'

/**
 * Tutor skills follow the Agent Skills pattern: the tutor sees each enabled skill's name and description, and loads its
 * instructions with the `use_skill` tool when a request calls for it. AI configuration editors manage the skills.
 * At most `enabled` skills are offered at once.
 */
export const tutorSkillLimits = { enabled: 12, description: 300, instructions: 4000, markdown: 5000 } as const
/** The largest body of a skill save, which carries the skill's `SKILL.md`. */
export const tutorSkillBodyBytes = textBodyBytes(tutorSkillLimits.markdown)

/** A skill name: lowercase words joined by hyphens, as the tutor calls it. */
export const tutorSkillName = /^[a-z][a-z0-9]*(?:-[a-z0-9]+){0,5}$/
export const tutorSkillNameChars = 40

export interface TutorSkillInput {
  markdown: string
  enabled: boolean
  /** The revision being replaced, or null for a new skill. */
  revision: number | null
}

export interface TutorSkill extends Omit<TutorSkillInput, 'revision'> {
  id: string
  name: string
  description: string
  revision: number
  updatedAt: number
}
