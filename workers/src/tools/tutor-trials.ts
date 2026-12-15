import { Hono } from 'hono'
import { z } from 'zod'
import { learningLimits, tutorLimits, tutorTrialBodyBytes, type TutorTrial } from '@testready/shared'
import { AuthoringSources } from '../learning/authoring-sources'
import { systemPromptField } from '../ai/settings'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { idField, localeField, notFound, parsed, trimmedField } from '../platform/request'
import { skillMarkdownField } from '../tutor/skill-file'
import { tutorTrial } from '../tutor/trial'

/**
 * Staff try draft tutor configurations here: the skills page a draft skill, the learning editor a draft guide, and
 * Manage → AI a draft of the site's system prompt.
 */
export const tutorTrialRoutes = new Hono<App>()
const route = hostedRoute(tutorTrialRoutes)

/**
 * `POST /tutor/trials` (`TutorTrialRequest`): a sample question with a draft skill, a learning's draft guide, a draft
 * system prompt, or several of them.
 */
const trialBody = z.strictObject({
  question: trimmedField(tutorLimits.questionChars), locale: localeField, skill: skillMarkdownField.optional(),
  guide: z.strictObject({ learningId: idField, instructions: trimmedField(learningLimits.guide) }).optional(),
  systemPrompt: systemPromptField.optional(),
}).refine(body => body.skill || body.guide || body.systemPrompt !== undefined, 'A trial tries a draft skill, guide or system prompt')

/**
 * Who may try the draft: AI configuration editors a skill or a system prompt, and the learning's guide previewers its
 * guide. Answers what the tutor knows of the learning for a guide, or the refusal.
 */
async function trialAccess(c: RequestContext, { skill, guide, systemPrompt }: z.output<typeof trialBody>) {
  if (skill || systemPrompt !== undefined) {
    const access = await reauthorize(c, 'ai.config.write')
    if (access.response) return { response: access.response }
  }
  const learning = guide ? await new AuthoringSources(c).guideTrial(guide.learningId) : null
  if (guide && !learning) return { response: notFound(c) }
  return { learning }
}

/** The one staff trial of the tutor, on the staff member's model and daily allowance; nothing of it is stored but token use. */
route('POST', '/tutor/trials', 'session', requestBodyLimit(tutorTrialBodyBytes), async c => {
  const body = await parsed(c, trialBody)
  const before = await trialAccess(c, body)
  if ('response' in before) return before.response
  const { learning } = before
  const trial = await tutorTrial(c, body.question, body.locale, {
    skill: body.skill && { name: body.skill.name, description: body.skill.description, instructions: body.skill.instructions },
    guide: body.guide && learning ? {
      instructions: body.guide.instructions,
      context: { learning: learning.learning, ...(learning.description && { description: learning.description }) },
    } : undefined,
    systemPrompt: body.systemPrompt,
  })
  if (trial instanceof Response) return trial
  // The answer took a model call: the staff member may have lost the right to try the draft meanwhile.
  const after = await trialAccess(c, body)
  return 'response' in after ? after.response : c.json(trial satisfies TutorTrial)
})
