import { Hono } from 'hono'
import { z } from 'zod'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { tutorSkillBodyBytes } from '@testready/shared'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { skillMarkdownField } from './skill-file'
import { TutorSkillRepository } from './skills'
import { idParam, parsed, revisionField } from '../platform/request'

/**
 * Tutor skills under AI configuration: readers list them with usage, editors create, change and enable them. Editors try
 * a draft with the tutor trial (`POST /tutor/trials`).
 */
export const tutorSkillRoutes = new Hono<App>()
const route = hostedRoute(tutorSkillRoutes)

const repository = (c: RequestContext) => new TutorSkillRepository(c)

const saveBody = z.strictObject({ markdown: skillMarkdownField, enabled: z.boolean(), revision: revisionField.nullable() })

route('GET', '/ai/skills', 'ai.config.read', async c => c.json({ skills: await repository(c).list() }))

route('PUT', '/ai/skills/:id', 'ai.config.write', requestBodyLimit(tutorSkillBodyBytes), async c => {
  const id = idParam(c, 'id')
  const { markdown, enabled, revision } = await parsed(c, saveBody)
  const skills = repository(c)
  const result = await skills.save(id, { ...markdown, enabled, revision })
  if (result === 'saved') return c.json({ skills: await skills.list() })
  const authorization = await reauthorize(c, 'ai.config.write')
  if (authorization.response) return authorization.response
  return fail(c, result === 'conflict' ? 'management_conflict' : result, 409)
})
