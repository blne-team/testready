import { learningLimits, lectureDraftLimits, lectureSteps, type CanvasItem, type LectureRecording, type RecordingCue, type MaterialReference } from '@testready/shared'
import type { StepDiagram, WrittenStep } from './authoring-input'
import { lectureCanvas, type LectureStep } from './card-layout'
import type { PlanningQuestion, PlanningSection } from './planner'

/** The lecture a composition is laid out for: its title and objectives, its current canvas, and its recording. */
export interface ComposedLecture {
  title: string
  objectives: string
  items: CanvasItem[]
  media: LectureRecording | null
}

/** A step's content with what it cites, asks and plays resolved against what the lecture may use. */
export interface ResolvedStep extends Pick<LectureStep, 'title' | 'narration' | 'explanation' | 'keyPoints' | 'example'> {
  diagram: StepDiagram
  sections: PlanningSection[]
  question?: PlanningQuestion
  moment?: RecordingCue
  /** A section from a slide deck whose page the step shows. */
  slide?: PlanningSection
}

/**
 * Lays out resolved steps on the lecture canvas. The lecture keeps the sections it already cited, adds those the steps
 * cite within the reference limit, and credits a step only with sections the lecture then cites. Each question is asked
 * once. A step keeps the id of the step frame in its place on the current canvas, and a quiz the id of the card that
 * asked the same question, so learners' notes and answers stay with them.
 */
export function composeLecture(lecture: ComposedLecture, steps: ResolvedStep[], cited: MaterialReference[]) {
  const earlierSteps = lectureSteps(lecture.items).map(step => step.frame)
  const earlierQuiz = (question: PlanningQuestion) => lecture.items.find(item => item.kind === 'quiz' &&
    item.question?.slug === question.slug && item.question.version === question.version && item.question.id === question.id)?.id
  const asked = new Set<string>()
  const references = new Map(cited.map(ref => [ref.materialId + ':' + ref.sectionId, ref]))
  const laidOut: LectureStep[] = steps.map((step, index) => {
    for (const { materialId, revision, sectionId } of step.sections) {
      if (references.size < learningLimits.references) references.set(materialId + ':' + sectionId, { materialId, revision, sectionId })
    }
    const key = step.question && `${step.question.slug}:${step.question.version}:${step.question.id}`
    const quiz = step.question && !asked.has(key!) ? (asked.add(key!), step.question) : undefined
    const nodes = new Set(step.diagram.nodes.map(node => node.id))
    return {
      id: earlierSteps[index]?.id, title: step.title, narration: step.narration, explanation: step.explanation, keyPoints: step.keyPoints, example: step.example,
      sources: step.sections.filter(section => references.has(section.materialId + ':' + section.sectionId))
        .map(section => [section.title, section.locator].filter(Boolean).join(' — ')),
      ...(step.diagram.nodes.length >= lectureDraftLimits.minDiagramNodes && { diagram: {
        nodes: step.diagram.nodes, edges: step.diagram.edges.filter(edge => nodes.has(edge.from) && nodes.has(edge.to)),
      } }),
      ...(step.slide?.slide && { slides: { materialId: step.slide.materialId, revision: step.slide.revision, page: step.slide.slide,
        caption: [step.slide.title, step.slide.locator].filter(Boolean).join(' — ') } }),
      ...(step.moment && lecture.media && { clip: { media: lecture.media.id, startMs: step.moment.startMs, caption: step.moment.chapter ?? step.title } }),
      ...(quiz && { quiz: { slug: quiz.slug, version: quiz.version, id: quiz.id, stem: quiz.stem, itemId: earlierQuiz(quiz) } }),
    }
  })
  return { items: lectureCanvas(lecture.title, lecture.objectives, laidOut), references: [...references.values()] }
}

/**
 * Resolves steps an author or agent wrote against the sections and questions the lecture may use, naming what it could
 * not: a section, question, recording moment or slide outside them is left out of its step and reported by its key
 * (`section:materialId:revision:sectionId`, `question:slug:version:id`, `moment:ms`, `slide:materialId:revision:page`).
 */
export function resolveWrittenSteps(steps: WrittenStep[], lecture: ComposedLecture,
  sections: PlanningSection[], questions: PlanningQuestion[]) {
  const unknown: string[] = []
  const resolved = steps.map(step => {
    const cited = step.sources.flatMap(ref => {
      const section = sections.find(entry => entry.materialId === ref.materialId && entry.revision === ref.revision && entry.sectionId === ref.sectionId)
      if (!section) unknown.push(`section:${ref.materialId}:${ref.revision}:${ref.sectionId}`)
      return section ?? []
    })
    const question = step.question ? questions.find(entry => entry.slug === step.question!.slug && entry.version === step.question!.version
      && entry.id === step.question!.id) : undefined
    if (step.question && !question) unknown.push(`question:${step.question.slug}:${step.question.version}:${step.question.id}`)
    const cues = lecture.media?.cues ?? []
    const moment = step.clipAtMs == null ? undefined : [...cues].reverse().find(cue => cue.startMs <= step.clipAtMs!)
    if (step.clipAtMs != null && !moment) unknown.push(`moment:${step.clipAtMs}`)
    const slide = step.slide ? sections.find(entry => entry.materialId === step.slide!.materialId && entry.revision === step.slide!.revision
      && entry.slide === step.slide!.page) : undefined
    if (step.slide && !slide) unknown.push(`slide:${step.slide.materialId}:${step.slide.revision}:${step.slide.page}`)
    return { ...step, sections: cited, question, moment, slide } satisfies ResolvedStep
  })
  return { steps: resolved, unknown }
}
