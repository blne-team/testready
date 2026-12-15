import { newId, tutorLimits, tutorSkillLimits, type findLocale, type TutorTrial } from '@testready/shared'
import { routeCompletion } from '../ai/learner-model'
import { fail, type RequestContext } from '../platform/http'
import { explainWithTutor, tutorInstructions } from './agent'
import { enabledTutorSkills, type TutorSkillEntry } from './skills'

/**
 * A draft tutor configuration staff try: a draft skill, a learning's draft guide with what the tutor knows of the
 * learning, and a draft of the site's system prompt.
 */
export interface TutorDraft {
  skill?: Omit<TutorSkillEntry, 'id'>
  guide?: { instructions: string; context: { learning: string; description?: string } }
  systemPrompt?: string
}

/**
 * Answers a staff member's sample question as the tutor answers learners, with `draft` in place of what learners get:
 * the enabled skills with the draft skill in place of one of its name, a learning's draft guide in that learning, and the
 * draft system prompt in place of the site's (the saved one otherwise); a draft skill of a new name only while the site's
 * enabled skills leave room for it (`tutorSkillLimits.enabled`, else `tutor_skill_limit`). The
 * trial reads no materials, catalog or mistakes, which are each learner's own to reach, and runs on the
 * staff member's model and daily allowance; nothing of it is stored but the model's token use. Answers the trial, or the
 * response that refused it.
 */
export async function tutorTrial(c: RequestContext, question: string, locale: NonNullable<ReturnType<typeof findLocale>>,
  draft: TutorDraft): Promise<TutorTrial | Response> {
  const model = await routeCompletion(c)
  if ('response' in model) return model.response
  const enabled = await enabledTutorSkills(c.env.DB)
  // A draft of a new name joins the enabled skills only while it could be enabled beside them.
  if (draft.skill && !enabled.some(skill => skill.name === draft.skill!.name) && enabled.length >= tutorSkillLimits.enabled) {
    return fail(c, 'tutor_skill_limit', 409)
  }
  const skills = draft.skill
    ? [...enabled.filter(skill => skill.name !== draft.skill!.name), { id: newId(), ...draft.skill }]
    : enabled
  const { explanation } = await explainWithTutor(model, {
    instructions: tutorInstructions({
      systemPrompt: draft.systemPrompt ?? model.systemPrompt, kind: draft.guide ? 'learning' : 'search', language: locale.name, guide: draft.guide?.instructions, skills,
      catalog: false, materials: false, mistakes: false, images: false,
    }),
    context: draft.guide?.context, history: [], message: question, maxTokens: tutorLimits.replyTokens,
  }, { skills })
  return { explanation }
}
