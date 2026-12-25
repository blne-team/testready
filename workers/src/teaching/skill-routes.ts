import { Hono } from 'hono'
import { z } from 'zod'
import { tutorSkillBodyBytes, type ItemPage, type TutorSkill } from '@testready/shared'
import { organizationRoute, unchanged } from '../access/routes'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/web/http'
import { idParam, numberParam, parsed, revisionField } from '../platform/web/request'
import { skillMarkdownField } from './skill-file'
import { TutorSkills } from './skills'

/** The ways of teaching an organization gives its assistant. */
export const tutorSkillRoutes = new Hono<App>()
const route = organizationRoute(tutorSkillRoutes)
const skills = (c: RequestContext) => new TutorSkills(c.get('scope'))
const saveBody = z.strictObject({ markdown: skillMarkdownField, enabled: z.boolean(), revision: revisionField.nullable() })
/** The answer when someone else changed the skill meanwhile. */
const movedOn = async (c: RequestContext, id: string) => {
  const now = await skills(c).one(id)
  return unchanged(c, undefined, now)
}

route('GET', '/ai/skills', 'ai.config.read', 'organization', async c => c.json({ items: await skills(c).list(), nextCursor: null } satisfies ItemPage<TutorSkill>))
route('PUT', '/ai/skills/:id', 'ai.config.write', 'organization', requestBodyLimit(tutorSkillBodyBytes), async c => {
  const id = idParam(c, 'id')
  const { markdown, enabled, revision } = await parsed(c, saveBody)
  const saved = await skills(c).save(id, { ...markdown, enabled, revision })
  if (typeof saved === 'string') return fail(c, saved, 409)
  return saved ? c.json(saved) : movedOn(c, id)
})
route('DELETE', '/ai/skills/:id', 'ai.config.write', 'organization', async c => {
  const id = idParam(c, 'id')
  return await skills(c).remove(id, numberParam(c.req.query('revision'), 0)) ? c.body(null, 204) : movedOn(c, id)
})
