import { Hono } from 'hono'
import { z } from 'zod'
import { tutorLimits, tutorSkillLimits, type TutorSkillTrial } from '@testready/shared'
import { routeCompletion } from '../ai/learner-model'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App, RequestContext } from '../platform/http'

import { tutorInstructions } from './agent'
import { skillMarkdownField, TutorSkillRepository } from './skills'
import { idParam, localeField, parsed, revisionField, trimmedField } from '../platform/request'

/** Tutor skills under AI configuration: readers list them with usage, editors create, change, enable and try them. */
export const tutorSkillRoutes = new Hono<App>()
const route = hostedRoute(tutorSkillRoutes)

const repository = (c: RequestContext) => new TutorSkillRepository(c)

const saveBody = z.strictObject({ markdown: skillMarkdownField, enabled: z.boolean(), revision: revisionField.nullable() })
const trialBody = z.strictObject({ markdown: skillMarkdownField, question: trimmedField(tutorSkillLimits.question), locale: localeField })

route('GET', '/ai/skills', 'ai.config', async c => c.json({ skills: await repository(c).list() }))

route('PUT', '/ai/skills/:id', 'ai.configure', async c => {
  const id = idParam(c, 'id')
  const { markdown, enabled, revision } = await parsed(c, saveBody)
  const skills = repository(c)
  const result = await skills.save(id, { ...markdown, enabled, revision })
  if (result === 'saved') return c.json({ skills: await skills.list() })
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  return c.json({ error: result === 'conflict' ? 'management_conflict' : result }, 409)
})

/** Answers a sample question with a draft skill on the editor's model and allowance. Only token usage is recorded. */
route('POST', '/ai/skills/trial', 'ai.configure', async c => {
  const { markdown: skill, question, locale } = await parsed(c, trialBody)
  const model = await routeCompletion(c)
  if ('response' in model) return model.response
  const instructions = tutorInstructions({
    kind: 'search', language: locale.name, skills: [], catalog: false, materials: false, practice: false, images: false, drawing: false,
  })
  const explanation = await model.text({
    system: `${instructions}\n\n<skill name="${skill.name}">\nThe learner's request calls for this skill. Follow it.\n${skill.instructions}\n</skill>`,
    prompt: question, maxTokens: Math.min(tutorLimits.replyTokens, model.remaining),
  })
  const after = await reauthorize(c, 'ai.configure')
  if (after.response) return after.response
  const trial: TutorSkillTrial = { explanation }
  return c.json(trial)
})
