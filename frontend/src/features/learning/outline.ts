import type { LearningCollection, LearningSpaceSummary, LessonSummary } from '@testready/shared'

export type OutlineLesson = LessonSummary & { completed: boolean }

/** A course or topic with the lessons and topics under it, in reading order, and the learner's progress through them. */
export interface OutlineTopic {
  space: LearningSpaceSummary
  lessons: OutlineLesson[]
  topics: OutlineTopic[]
  total: number
  completed: number
}

/** Lessons in reading order: a topic's own lessons come before the lessons of its subtopics. */
export function outlineLessons(topic: OutlineTopic): OutlineLesson[] {
  return [...topic.lessons, ...topic.topics.flatMap(outlineLessons)]
}

/** The outline under `spaceId`. */
export function buildOutline(collection: LearningCollection, spaceId: string): OutlineTopic | undefined {
  const space = collection.spaces.find(item => item.id === spaceId)
  if (!space) return
  const lessons = collection.lessons.filter(lesson => lesson.spaceId === spaceId)
  const topics = collection.spaces.filter(item => item.parentId === spaceId)
    .map(child => buildOutline(collection, child.id))
    .filter((topic): topic is OutlineTopic => !!topic)
  const total = lessons.length + topics.reduce((sum, topic) => sum + topic.total, 0)
  const completed = lessons.filter(lesson => lesson.completed).length + topics.reduce((sum, topic) => sum + topic.completed, 0)
  return { space, lessons, topics, total, completed }
}

/** The course (top-level space) a space belongs to, followed by the topics down to the space itself. */
export function spacePath(collection: LearningCollection, spaceId: string) {
  const byId = new Map(collection.spaces.map(item => [item.id, item]))
  const path: LearningSpaceSummary[] = []
  for (let item = byId.get(spaceId); item; item = item.parentId ? byId.get(item.parentId) : undefined) path.unshift(item)
  return path
}

/** The first lesson the learner hasn't completed, in reading order. */
export function nextIncomplete(topic: OutlineTopic) {
  return outlineLessons(topic).find(lesson => !lesson.completed)
}
