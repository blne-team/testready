import matter from '@11ty/gray-matter'
import { z } from 'zod'
import { tutorSkillLimits, tutorSkillName, tutorSkillNameChars } from '@testready/shared'

/** A skill's `SKILL.md`, read one way wherever it is stored or tried. This module imports packages alone, so a script loads it as it is. */

/** A `SKILL.md` as its frontmatter (name and description) and its instructions. */
export function decodeSkill(markdown: string) {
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
