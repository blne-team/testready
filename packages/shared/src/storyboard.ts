import { lessonSteps, type LearnerLesson, type LessonDocument } from './lesson.ts'

/** A picture of a lesson in its storyboard: how the board looks after `applied` steps, or halfway through the last of them. */
export interface StoryboardFrame { applied: number; page: string; step: string; moment: 'middle' | 'end' }

/**
 * A lesson as pictures, in playing order: every step as it ends, and before that halfway through a step that moves
 * something. Authors see them all in the editor, and an agent a few at a time (`storyboardLimits`).
 */
export const storyboard = (lesson: LessonDocument | LearnerLesson): StoryboardFrame[] => lessonSteps(lesson).flatMap(({ step, page }, index) =>
  (step.cues?.length ? ['middle', 'end'] as const : ['end'] as const).map(moment => ({ applied: index + 1, page, step: step.id, moment })))

/** The position in its step a storyboard frame shows. */
export const framePosition = ({ moment }: StoryboardFrame) => moment === 'middle' ? 0.5 : 1

/** One picture an agent looks at holds at most `frames` of a page's storyboard, so that their words stay readable. */
export const storyboardLimits = { frames: 6 } as const
