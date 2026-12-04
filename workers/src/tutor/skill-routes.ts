import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { findLocale, tutorLimits, tutorSkillLimits, tutorSkillName, tutorSkillNameChars, type TutorSkillInput, type TutorSkillTrial } from '@testready/shared'
import { learnerModel, recordDailyUsage, withinDailyBudget } from '../ai/access'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, integer, payload, textField, trimmedText, uuid, type App, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { tutorInstructions } from './agent'
import { TutorSkillRepository } from './skills'

/** Tutor skills under AI configuration: readers list them with usage, editors create, change, enable and try them. */
export const tutorSkillRoutes = new Hono<App>()
const route = hostedRoute(tutorSkillRoutes)

const repository = (c: RequestContext) => new TutorSkillRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)

function readSkill(body: Record<string, unknown>): Omit<TutorSkillInput, 'enabled' | 'revision'> {
  const name = typeof body.name === 'string' ? body.name.trim() : body.name
  if (typeof name !== 'string' || name.length > tutorSkillNameChars || !tutorSkillName.test(name)) return badRequest()
  return {
    name,
    description: trimmedText(body.description, tutorSkillLimits.description),
    instructions: trimmedText(body.instructions, tutorSkillLimits.instructions),
  }
}

route('GET', '/ai/skills', 'ai.config', async c => c.json({ skills: await repository(c).list() }))

route('PUT', '/ai/skills/:id', 'ai.configure', async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  if (typeof body.enabled !== 'boolean') return badRequest()
  const revision = body.revision === null ? null : integer(body.revision, 0)
  const skills = repository(c)
  const result = await skills.save(id, { ...readSkill(body), enabled: body.enabled, revision })
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  if (result === 'conflict') return c.json({ error: 'management_conflict' }, 409)
  if (result !== 'saved') return c.json({ error: result }, 409)
  return c.json({ skills: await skills.list() })
})

/** Answers a sample question with a draft skill. Only token usage is recorded. */
route('POST', '/ai/skills/trial', 'ai.configure', async c => {
  const body = await payload(c)
  const skill = readSkill(body)
  const question = trimmedText(body.question, tutorSkillLimits.question)
  const language = findLocale(body.locale)
  if (!language) return badRequest()
  const actorId = c.get('actor').id
  if (!await withinDailyBudget(c.env.DB, actorId)) return c.json({ error: 'ai_daily_limit' }, 429)
  const { complete, error } = await learnerModel(c.env, actorId)
  if (error) return c.json({ error }, error === 'rate_limited' ? 429 : 503)
  const before = await reauthorize(c, 'ai.configure')
  if (before.response) return before.response
  const instructions = tutorInstructions({
    kind: 'search', language: language.name, skills: [], catalog: false, materials: false, practice: false, images: false, drawing: false,
  })
  const explanation = await complete.text({
    system: `${instructions}\n\n<skill name="${skill.name}">\nThe learner's request calls for this skill. Follow it.\n${skill.instructions}\n</skill>`,
    prompt: question, maxTokens: tutorLimits.replyTokens,
  }, tokens => recordDailyUsage(c.env.DB, actorId, tokens))
  const after = await reauthorize(c, 'ai.configure')
  if (after.response) return after.response
  const trial: TutorSkillTrial = { explanation }
  return c.json(trial)
})
