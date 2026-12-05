import { guidePreviewLimits } from '@testready/shared'
import type { LearnerCompletion } from '../ai/learner-model'
import { tutorInstructions } from '../tutor/agent'

/**
 * The Learning tutor's own instructions with the draft guide, so staff see the guide applied as learners will. A preview
 * has no study materials, tools or skills, so it answers without citations.
 */
const system = (language: string, instructions: string) => `Answer this staff test question as the tutor would answer a learner studying this learning with the draft teaching guide below. This preview has no study materials or tools: answer without citations or tool calls, and do not remark that materials are missing.

${tutorInstructions({
  kind: 'learning', language, guide: instructions, skills: [], catalog: false, materials: false, practice: false, images: false, drawing: false,
})}`

/**
 * Answers a staff test question as the tutor would while following the draft guide `instructions`, in `language`, the
 * staff member's interface language, which tutor replies follow.
 */
export function previewGuide(complete: LearnerCompletion, language: string, instructions: string, question: string) {
  return complete.text({ system: system(language, instructions), prompt: JSON.stringify({ question }), maxTokens: guidePreviewLimits.outputTokens })
}
