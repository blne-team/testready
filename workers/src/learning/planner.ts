import { z } from 'zod'
import { learningLimits, learningPlanLimits, lectureDraftLimits, newId, type LectureInput, type MaterialReference, type ModuleInput } from '@testready/shared'
import type { LearnerCompletion } from '../ai/learner-model'
import { lectureCanvas } from './card-layout'

/** A section of the collection's published materials the planner may cite, by its prompt label. */
export interface PlanningSection extends MaterialReference {
  title: string
  locator: string
  text: string
  /** The page of its material's document the section comes from, when the material keeps one: a slide that can be shown. */
  slide?: number | null
}

/** A question of the collection's practice releases the planner or drafter may use for a checkpoint or quiz. */
export interface PlanningQuestion {
  slug: string
  version: number
  id: string
  stem: string
}

interface PlanningRequest {
  title: string
  description: string
  instructions: string
  /** The site's content language, which every title, objective and key point is written in. */
  language: string
  sections: PlanningSection[]
  questions: PlanningQuestion[]
}

/** A planned module with its lectures, ready to save as drafts after the learning's modules, in order. */
export interface PlannedModule {
  id: string
  input: ModuleInput
  lectures: { id: string; input: LectureInput; items: ReturnType<typeof lectureCanvas> }[]
}

const text = (max: number) => z.string().trim().min(1).max(max)
const plan = z.object({
  modules: z.array(z.object({
    title: text(learningLimits.title),
    description: z.string().trim().max(learningLimits.description),
    lectures: z.array(z.object({
      title: text(learningLimits.title),
      objectives: text(learningLimits.objectives).describe('What the learner can do after the lecture, as observable actions'),
      steps: z.array(z.object({
        title: text(learningLimits.title),
        keyPoints: z.array(text(lectureDraftLimits.keyPointChars)).min(1).max(lectureDraftLimits.keyPoints),
      })).min(lectureDraftLimits.minSteps).max(lectureDraftLimits.steps),
      sources: z.array(z.string()).max(learningLimits.references),
      questions: z.array(z.string()).max(learningLimits.questions),
    })).min(1).max(learningPlanLimits.lectures),
  })).min(1).max(learningPlanLimits.modules),
  gaps: z.array(text(learningPlanLimits.gapChars)).max(learningPlanLimits.gaps)
    .describe('Topics the question bank tests or the author asked for that the materials do not support'),
})
type Plan = z.infer<typeof plan>

const system = `You design the syllabus of a course that prepares learners for an exam, from the course's own study materials and question bank.

Plan modules that each hold a few lectures, organised around what the exam tests rather than the chapter order of a book, and ordered so that each lecture builds on the ones before it. Give each module a description that states, in one sentence, the ability the learner gains from it. Give the topics the question bank tests the most room, and where its questions ask the learner to apply a procedure, rule or table to a case, teach how to find and apply it, not only what it says. For each lecture:
- give a short, specific title and objectives written as observable actions (calculate, identify, look up, explain why), each one taught by the cited sections and checked by a question where the bank has one;
- outline its steps: ${lectureDraftLimits.minSteps} to ${lectureDraftLimits.steps} steps a learner goes through in order, one idea each (for a procedure: the idea and where its rule or table is found, a worked case, a guided attempt that names the common mistake, and a check on a new case). Give each step a short title and the key points it must leave the learner with, one idea per point in plain sentences a learner can read without the source;
- cite the material sections it teaches from by their [S…] labels, and only sections that support it;
- choose checkpoint questions by their [Q…] labels that test exactly what the lecture teaches, from one practice set, or none, preferring questions that apply the idea to a new case over recall.
Account for every section that teaches something the question bank tests: cite it in at least one lecture.
Every key point must be supported by the lecture's cited sections; give section, rule and table numbers and values only as those sections state them, and do not invent content they do not support. List under gaps each topic the question bank tests or the author asked for that the materials cannot teach, so the author can add material.
Follow the author's instructions where they are given. Submit the plan with the result tool.`

/** The labelled materials and questions the planner reads, within the plan limits. */
function planningPrompt(request: PlanningRequest) {
  const { sections, questions } = labelledSources(request, {
    chars: learningPlanLimits.materialChars, minChars: learningPlanLimits.minSectionChars, stemChars: learningPlanLimits.stemChars,
  })
  return `Course: ${request.title}
${request.description ? `About: ${request.description}\n` : ''}Write in ${request.language}.
${request.instructions ? `Author's instructions:\n${request.instructions}\n` : ''}
Materials:
${sections.join('\n\n') || '(none)'}

Question bank:
${questions.join('\n') || '(none)'}`
}

/**
 * The sections and questions a prompt offers, labelled [S1]… and [Q1]… in order. The rows come bounded from SQL (how many
 * sections and questions, and how much of each section); here each section's text shares `chars` equally, at least
 * `minChars` each while the budget lasts, and each stem is shown to `stemChars`. `describe` adds what else a section line
 * says, such as its slide.
 */
export function labelledSources(request: { sections: PlanningSection[]; questions: PlanningQuestion[] },
  limits: { chars: number; minChars: number; stemChars: number }, describe: (section: PlanningSection) => string = () => '') {
  const share = Math.max(Math.floor(limits.chars / Math.max(request.sections.length, 1)), limits.minChars)
  let budget = limits.chars
  const sections = request.sections.flatMap((section, index) => {
    if (budget <= 0) return []
    const excerpt = section.text.slice(0, Math.min(share, budget))
    budget -= excerpt.length
    return [`[S${index + 1}] ${section.title}${section.locator ? ` — ${section.locator}` : ''}${describe(section)}\n${excerpt}`]
  })
  const questions = request.questions.map((question, index) => `[Q${index + 1}] (${question.slug}) ${question.stem.slice(0, limits.stemChars)}`)
  return { sections, questions }
}

/** The entry of `from` that a label such as `[S3]` names with `prefix`, or undefined when it names none. */
export function labelled<T>(prefix: 'S' | 'Q' | 'T', value: string, from: readonly T[]) {
  const index = Number(new RegExp(`^\\[?${prefix}(\\d+)\\]?$`).exec(value.trim())?.[1] ?? 0) - 1
  return index >= 0 && index < from.length ? from[index] : undefined
}

/** Asks the model for a syllabus plan grounded in the request's materials and questions. */
export async function planSyllabus(complete: LearnerCompletion, request: PlanningRequest) {
  return complete.object({ system, prompt: planningPrompt(request), schema: plan, maxTokens: learningPlanLimits.outputTokens })
}

/**
 * The plan as module and lecture drafts: cited labels become the sections they name, checkpoint labels the questions of
 * the first labelled question's practice set, and each lecture's outline its canvas: a step frame per stage holding its
 * key points. Labels the request did not offer are dropped.
 */
export function plannedSyllabus(result: Plan, request: PlanningRequest): PlannedModule[] {
  const pick = <T>(labels: string[], prefix: 'S' | 'Q', from: T[]) => [...new Set(labels.flatMap(value => labelled(prefix, value, from) ?? []))]
  return result.modules.map(module => ({
    id: newId(),
    input: { title: module.title, description: module.description },
    lectures: module.lectures.map(lecture => {
      const questions = pick(lecture.questions, 'Q', request.questions)
      const set = questions[0]
      const checkpoint = set ? questions.filter(question => question.slug === set.slug && question.version === set.version) : []
      const references = pick(lecture.sources, 'S', request.sections)
        .map(({ materialId, revision, sectionId }) => ({ materialId, revision, sectionId }))
      return {
        id: newId(),
        input: {
          title: lecture.title, objectives: lecture.objectives, references, links: [],
          practice: set ? { slug: set.slug, version: set.version, questionIds: checkpoint.map(question => question.id) } : null,
        },
        // The outline of its steps; the lecture drafter fills each with an explanation, a worked example and a quiz.
        items: lectureCanvas(lecture.title, lecture.objectives,
          lecture.steps.map(step => ({ title: step.title, narration: '', explanation: '', keyPoints: step.keyPoints, example: '', sources: [] }))),
      }
    }),
  }))
}
