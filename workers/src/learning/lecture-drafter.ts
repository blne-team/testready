import { z } from 'zod'
import { formatMediaTime, learningLimits, lectureDraftLimits, lectureSteps, type CanvasItem, type MaterialReference } from '@testready/shared'
import type { LearnerCompletion } from '../ai/learner-model'
import { stepContent } from './authoring-input'
import { composeLecture, type ComposedLecture, type ResolvedStep } from './lecture-composer'
import { labelled, labelledSources, type PlanningQuestion, type PlanningSection } from './planner'

/** What the lecture drafter reads: the lecture, its learning, the sections and questions it may use, and its recording. */
interface DraftingRequest {
  learning: { title: string; description: string; guide: string | null }
  lecture: ComposedLecture
  instructions: string
  /** The site's content language, which the lecture is written in. */
  language: string
  sections: PlanningSection[]
  questions: PlanningQuestion[]
}

/**
 * What a step does: activate what the learner knows or have them predict, explain one idea, work an example in full,
 * guide the learner through an attempt with a hint, or check they can do it alone.
 */
const stepPurposes = ['predict', 'explain', 'worked_example', 'guided_attempt', 'check'] as const
const lecture = z.object({
  steps: z.array(z.object({
    purpose: z.enum(stepPurposes).describe('What the step does for the learner'),
    ...stepContent,
    sources: z.array(z.string()).max(learningLimits.references),
    clip: z.string().describe('A [T…] label of the recording moment this step should play, or an empty string'),
    slide: z.string().describe('The [S…] label of a slide to show in this step, among sections marked as slides, or an empty string'),
    quiz: z.string().describe('A [Q…] label of the question that checks this step, or an empty string'),
  })).min(lectureDraftLimits.minSteps).max(lectureDraftLimits.steps),
})
type Draft = z.infer<typeof lecture>

const system = `You are an expert teacher who designs one lecture of an exam-preparation course. The lecture is presented on a canvas as a sequence of steps, like slides: while a step is presented its narration is read aloud and its items appear one by one in this order: the explanation, a diagram, the key points, a worked example, a clip of the lecture recording, and a quiz.

Design the lecture so that a learner who has never met the topic can follow it and then pass the exam questions on it:
- Give every step a purpose. Open with predict (what the learner already knows, or a question to think about before the answer), then explain one idea per step in a sensible teaching order. When the objectives ask the learner to calculate, solve, look up or apply a procedure, include a worked_example step with every step of the reasoning and a check that confirms the answer, then a guided_attempt step whose example is a new case for the learner to try, naming the likely mistake and giving a hint before the answer, and end with a check step whose quiz tests the objective on a new case. When the procedure depends on a rule or table, teach where it is found and which conditions and notes change the value, as the sections give them. Carry one worked case through the lecture where you can, so later steps build on it. Keep the outline's steps when one is given, and add or split steps only when the content needs it.
- narration: what the teacher says, in a natural spoken voice, ${lectureDraftLimits.minNarrationWords} to ${lectureDraftLimits.maxNarrationWords} words. Explain why, not just what; point at the diagram and the example as they appear; end by saying what to remember. It is read aloud, so say formulas, operators and units in words as a teacher would ("V equals I times R", "kilovolt-amperes"), never as symbols or LaTeX.
- explanation: the written core of the step that stays on the canvas, short paragraphs a learner can reread, with formulas written out in plain text.
- diagram: when a relationship, process or structure is clearer drawn, ${lectureDraftLimits.minDiagramNodes} to ${lectureDraftLimits.diagramNodes} labelled boxes joined by labelled arrows (for example cause and effect, the parts of a formula, the stages of a process). Leave nodes empty when a diagram would not help.
- keyPoints: what the learner must leave the step with, one idea per point, at most ${lectureDraftLimits.keyPoints}, each a statement a learner could check against the sources rather than a topic label.
- example: a concrete worked example with real numbers or a real case, every step of the reasoning shown with its units and the rule, table or formula it applies, and the check that confirms the answer. Values read from a rule or table must come from the cited sections. Leave it empty only for a purely conceptual step.
- slide: when a cited section is a slide of a deck (marked "slide N"), the [S…] label of the slide this step teaches from, shown in a slides player so the learner sees the deck itself; the narration and explanation then teach from it rather than restate it. Otherwise an empty string.
- clip: when the lecture recording covers this step, the [T…] label of the moment to play; otherwise an empty string.
- quiz: for explain, guided_attempt and check steps, the [Q…] label of one question that checks exactly that step and needs nothing the lecture has not taught by then, each question at most once. Prefer questions that apply the idea to a new case over recall, and whose wrong options match common mistakes; leave it empty when no question fits.
- sources: the [S…] labels of the sections the step teaches from. Every fact must come from those sections: give section, rule and table numbers and values only as they state them, and do not invent content they do not support.
Write in the requested language. Follow the author's instructions and the course's teaching guide where given. Submit the lecture with the result tool.`

/** The lecture's current steps, as learners go through them, with the notes in each: the outline the drafter keeps. */
function outline(items: CanvasItem[]) {
  return lectureSteps(items).map(({ frame, items: inside }, index) =>
    [`${index + 1}. ${frame.text}`, ...inside.filter(item => item.kind === 'note').map(item => `  - ${item.text}`)].join('\n'))
}

function draftingPrompt(request: DraftingRequest) {
  const { sections, questions } = labelledSources(request, {
    chars: lectureDraftLimits.passageChars, minChars: lectureDraftLimits.minPassageChars, stemChars: lectureDraftLimits.stemChars,
  }, section => section.slide ? ` (slide ${section.slide})` : '')
  const cues = request.lecture.media?.cues.map((cue, index) => `[T${index + 1}] ${formatMediaTime(cue.startMs)} ${cue.text}`) ?? []
  const steps = outline(request.lecture.items)
  return `Course: ${request.learning.title}
${request.learning.description ? `About the course: ${request.learning.description}\n` : ''}Lecture: ${request.lecture.title}
${request.lecture.objectives ? `Objectives: ${request.lecture.objectives}\n` : ''}Write in ${request.language}.
${request.learning.guide ? `Teaching guide:\n${request.learning.guide}\n` : ''}${request.instructions ? `Author's instructions:\n${request.instructions}\n` : ''}${steps.length ? `Outline to keep:\n${steps.join('\n')}\n` : ''}
Materials:
${sections.join('\n\n') || '(none)'}

Question bank:
${questions.join('\n') || '(none)'}
${cues.length ? `\nLecture recording transcript:\n${cues.join('\n')}` : ''}`
}

/** Asks the model to write the lecture's steps from the request's materials, questions and recording. */
export function draftLecture(complete: LearnerCompletion, request: DraftingRequest) {
  return complete.object({ system, prompt: draftingPrompt(request), schema: lecture, maxTokens: lectureDraftLimits.outputTokens })
}

/**
 * The drafted lecture as its canvas and the sections it cites: labels become the sections, questions and recording moments
 * they name, each question is asked at most once, and labels the request did not offer are dropped. The lecture keeps the
 * sections it already cited, within the reference limit.
 */
export function draftedLecture(draft: Draft, request: DraftingRequest, cited: MaterialReference[]) {
  /** Labels the model used that the request did not offer, reported to the author. */
  const unknown = new Set<string>()
  const at = <T>(value: string, prefix: 'S' | 'Q' | 'T', from: readonly T[]) => {
    const found = labelled(prefix, value, from)
    if (found === undefined) unknown.add(value.trim())
    return found
  }
  const steps: ResolvedStep[] = draft.steps.map(step => ({
    ...step,
    sections: [...new Set(step.sources.flatMap(label => at(label, 'S', request.sections) ?? []))],
    question: step.quiz ? at(step.quiz, 'Q', request.questions) : undefined,
    moment: request.lecture.media && step.clip ? at(step.clip, 'T', request.lecture.media.cues) : undefined,
    slide: step.slide ? [at(step.slide, 'S', request.sections)].find(section => section?.slide) : undefined,
  }))
  return { ...composeLecture(request.lecture, steps, cited), unknown: [...unknown].filter(Boolean) }
}
