import type { AuthoredLecture, LearningWorkspace, SyllabusOrder } from '@testready/shared'
import { syllabusModules } from '../outline'
import { upsert } from '../upsert'

export function syllabusOrder({ modules, lectures }: LearningWorkspace): SyllabusOrder {
  return {
    modules: syllabusModules(modules, lectures).map(({ id, revision, lectures }) => ({
      id, revision, lectures: lectures.map(({ id, revision }) => ({ id, revision })),
    })),
  }
}

export function updateSyllabusLecture(workspace: LearningWorkspace, lecture: AuthoredLecture, modules = workspace.modules): LearningWorkspace {
  return { ...workspace, modules, lectures: upsert(workspace.lectures, lecture) }
}
