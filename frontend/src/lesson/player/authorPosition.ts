import { lessonAnswer, lessonQuestion, lessonSteps, rightResponse, type LessonDocument, type LessonPosition } from '@testready/shared'

/** Where an author opens `lesson` at step `step`: every question asked before it is answered right, as a learner who got there left them. */
export function authorPosition(lesson: LessonDocument, step: number): LessonPosition {
  const answers = lessonSteps(lesson).slice(0, Math.max(0, step - 1)).flatMap(({ step: { ask } }) => {
    const question = ask ? lessonQuestion(lesson, ask) : undefined
    return question ? [[question.id, lessonAnswer(question.item, rightResponse(question.item), { correct: true })] as const] : []
  })
  return { step, answers: Object.fromEntries(answers) }
}
