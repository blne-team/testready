import matter from '@11ty/gray-matter'
import { z } from 'zod'
import { newId, tutorSkillLimits, tutorSkillName, tutorSkillNameChars } from '@testready/shared'

/**
 * A skill's `SKILL.md`: how every path that stores one reads it (the Tutor skills page's import and save, the staff trial,
 * and the example skills the local preview and the tests import). This module imports packages alone, so the local
 * preview script loads it as it is.
 */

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

/** SQL: one more skill may be enabled (`tutorSkillLimits.enabled`) besides skill ?1. */
export const enabledRoom = `(SELECT COUNT(*) FROM tutor_skills WHERE enabled = 1 AND id <> ?1) < ${tutorSkillLimits.enabled}`

/**
 * The statements that import the skills of `files` (each a `SKILL.md`), enabled, as the Tutor skills page imports one:
 * each read with `skillMarkdownField` (a file that is not a valid skill throws), named by its own name, and stored while the
 * site's enabled limit has room; a skill of a name already stored stays as it is.
 */
export function enabledSkillImports(db: D1Database, files: readonly string[]) {
  const now = Date.now()
  return files.map(file => {
    const { name, markdown } = skillMarkdownField.parse(file)
    return db.prepare(`INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at)
      SELECT ?1, ?2, ?3, 1, 0, ?4 WHERE ${enabledRoom} ON CONFLICT(name) DO NOTHING`).bind(newId(), name, markdown, now)
  })
}
