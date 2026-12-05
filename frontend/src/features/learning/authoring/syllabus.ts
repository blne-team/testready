import type { AuthoredLecture, LearningWorkspace, SyllabusOrder } from '@testready/shared'
import { inSyllabusOrder } from '../outline'
import { upsert } from '../upsert'

export function syllabusOrder({ modules, lectures }: LearningWorkspace): SyllabusOrder {
  return {
    modules: inSyllabusOrder(modules).map(({ id, revision }) => ({
      id, revision,
      lectures: inSyllabusOrder(lectures.filter(lecture => lecture.moduleId === id)).map(({ id, revision }) => ({ id, revision })),
    })),
  }
}

export function updateSyllabusLecture(workspace: LearningWorkspace, lecture: AuthoredLecture, modules = workspace.modules): LearningWorkspace {
  return { ...workspace, modules, lectures: upsert(workspace.lectures, lecture) }
}
