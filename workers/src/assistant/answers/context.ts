import {
  itemText, lessonPageText, responseText, solutionText, type AssistantPlace, type CoursePage, type LearnerLessonPages, type LearningOverview, type LectureRead, type SavedAttempt,
} from '@testready/shared'
import type { AgentCalls } from '../../mcp/app-call'
import { openers } from '../../mcp/tools/look'

/**
 * What the assistant knows of where someone is. All of it is what the page itself reads, asked for in their own session,
 * so it holds nothing they may not see: a question's solution is there once they answered it, and never before.
 */
export interface PlaceContext {
  /** What is on the page, for the model. */
  page: object
  /** What the page is about by name, for the title of a conversation that begins here. */
  name?: string
  /** What the reply will rest on by being asked here. */
  sources: string[]
  learningId?: string
  /** The lesson's questions on the board that wait for their answer, by id. */
  stops?: string[]
}

/** The lesson page the learner is on, as far as they have come, with what led to it by title. */
async function lessonAt({ json }: AgentCalls, path: string, read: LectureRead, step: number) {
  let { lesson } = read
  let before = 0
  for (;;) {
    for (const page of lesson.pages) {
      const here = step - before
      if (here <= page.steps.length || (page === lesson.pages.at(-1) && lesson.nextCursor === null)) {
        const solved = Object.keys(lesson.answers)
        const shown = new Set(page.steps.slice(0, Math.max(1, here)).flatMap(entry => entry.ops).filter(op => op.op === 'add').map(op => op.id))
        const waiting = page.objects.filter(object => object.kind === 'question' && shown.has(object.id) && !solved.includes(object.id)).map(object => object.id)
        return { page: { onTheBoard: lessonPageText(page, Math.max(1, here), solved), step, ...waiting.length && { waitsForTheirAnswer: true } }, stops: waiting }
      }
      before += page.steps.length
    }
    const { status, body } = await json({ method: 'GET', path: `${path}/lesson?cursor=${lesson.nextCursor}` })
    // The lecture may have been published again meanwhile: what was read already still says what it is about.
    if (status !== 200) return { page: { step }, stops: [] }
    lesson = body as LearnerLessonPages
  }
}

/** The question an attempt is at: with its options, their answer, the verdict and the solution once they answered (`waiting.ts` says why not before). */
function questionAt({ currentQuestion: slot, ...attempt }: SavedAttempt) {
  const about = { practising: attempt.title, answered: attempt.answered, of: attempt.questionCount, status: attempt.status }
  if (slot?.state !== 'available') return about
  const { question: { item }, response, feedback } = slot
  return {
    ...about, ...response ? { question: itemText(item), theirAnswer: responseText(item, response) } : { question: item.prompt, waitsForTheirAnswer: true },
    ...feedback && {
      right: feedback.correct, ...feedback.aiFeedback && { feedback: feedback.aiFeedback },
      ...feedback.key && { solution: solutionText(feedback.key), ...feedback.key.explanation && { explanation: feedback.key.explanation } },
    },
  }
}

const kindReaders: { [K in AssistantPlace['kind']]: (calls: AgentCalls, place: Extract<AssistantPlace, { kind: K }>) => Promise<PlaceContext | null> } = {
  async lecture(calls, { learningId, lectureId, step }) {
    const path = `/learnings/${learningId}/lectures/${lectureId}`
    const { status, body } = await calls.json({ method: 'GET', path })
    if (status !== 200) return null
    const read = body as LectureRead
    const { title, objectives } = read.lecture
    const { page, stops } = await lessonAt(calls, path, read, step)
    return { page: { lecture: title, objectives, ...page }, sources: [lectureId], learningId, name: title, stops }
  },
  async learning(calls, { learningId }) {
    const { status, body } = await calls.json({ method: 'GET', path: `/learnings/${learningId}` })
    if (status !== 200) return null
    const { title, description, modules, lectures } = (body as { learning: LearningOverview }).learning
    return {
      page: { learning: title, description, modules: modules.map(module => ({
        title: module.title, lectures: lectures.filter(lecture => lecture.moduleId === module.id).map(({ id, title: name, started, completed }) => ({ id, title: name, ...completed ? { completed } : started && { started } })),
      })) },
      sources: [learningId], learningId, name: title,
    }
  },
  async course(calls, { courseId }) {
    const { status, body } = await calls.json({ method: 'GET', path: `/courses/${courseId}` })
    if (status !== 200) return null
    const { course, paths, sets, exams } = body as CoursePage
    const named = (rows: readonly { id: string; title: string }[]) => rows.map(({ id, title }) => ({ id, title }))
    return { page: { course: course.title, summary: course.summary, learnings: named(paths.items), practiceSets: named(sets.items), exams: named(exams.items) }, sources: [courseId], name: course.title }
  },
  async material(calls, { materialId }) {
    const { status, body } = await calls.json({ method: 'GET', path: `/materials/${materialId}/published` })
    return status === 200 ? { page: { material: body, id: materialId }, sources: [materialId], name: (body as { title: string }).title } : null
  },
  async attempt(calls, { attemptId }) {
    const { status, body } = await calls.json({ method: 'GET', path: `/practice/attempts/${attemptId}` })
    if (status !== 200) return null
    const { attempt } = body as { attempt: SavedAttempt }
    return { page: questionAt(attempt), sources: [], name: attempt.title }
  },
  async preparing(calls, { what, id }) {
    if (!id) return { page: { preparing: `the ${what.replace('_', ' ')}s of the organization` }, sources: [] }
    const { status, body } = await calls.json({ method: 'GET', path: openers[what](id) })
    return status === 200 ? { page: { preparing: what, id, [what]: body }, sources: [id] } : null
  },
  async managing(calls, { what, id }) {
    if (!id || (what !== 'person' && what !== 'group')) return { page: { managing: what }, sources: [] }
    const { status, body } = await calls.json({ method: 'GET', path: openers[what](id) })
    return status === 200 ? { page: { managing: what, id, [what]: body }, sources: [] } : null
  },
  page: async (_calls, { page }) => ({ page: { page }, sources: [] }),
}

/** What the page someone asks on holds; null when they cannot open it. */
export const readPlace = (calls: AgentCalls, place: AssistantPlace) =>
  kindReaders[place.kind](calls, place as never) as Promise<PlaceContext | null>
