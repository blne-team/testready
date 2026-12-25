import { lessonSteps, type LearnerLesson, type LessonDocument, type LessonStep } from './lesson.ts'
import { momentPosition } from './lesson-moments.ts'
import { cueEnd } from './lesson-motion.ts'

/** A picture of a lesson in its storyboard: how the board looks after `applied` steps, or halfway through what the last of them moves, at `position` in it. */
export interface StoryboardFrame { applied: number; page: string; step: string; moment: 'middle' | 'end'; position: number }

/** Halfway through the longest movement of a step, or through the step when nothing in it takes time. */
function middleOf({ say, cues = [] }: LessonStep) {
  const movements = cues.flatMap(cue => {
    const end = cue.track === 'state' ? undefined : cueEnd(cue)
    if (end === undefined) return []
    const [from, to] = [momentPosition(say, cue.at), momentPosition(say, end)]
    return [{ length: to - from, middle: (from + to) / 2 }]
  })
  return movements.sort((a, b) => b.length - a.length)[0]?.middle ?? 0.5
}

/**
 * A lesson as pictures, in playing order: every step as it ends, and before that halfway through what it
 * moves. Authors see them all in the editor, and an agent a few at a time (`storyboardLimits`).
 */
export const storyboard = (lesson: LessonDocument | LearnerLesson): StoryboardFrame[] => lessonSteps(lesson).flatMap(({ step, page }, index) =>
  (step.cues?.length ? ['middle', 'end'] as const : ['end'] as const).map(moment =>
    ({ applied: index + 1, page, step: step.id, moment, position: moment === 'middle' ? middleOf(step) : 1 })))

/** One picture an agent looks at holds at most `frames` of a page's storyboard, so that their words stay readable. */
export const storyboardLimits = { frames: 6 } as const
