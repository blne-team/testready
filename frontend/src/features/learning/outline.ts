import type { LearningOverview, LearningPlace, LectureSummary, ModuleSummary } from '@testready/shared'

export function inSyllabusOrder<T extends { position: number; id: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

/** Each module in syllabus order with its lectures in order. */
export function syllabusModules<M extends ModuleSummary, T extends LectureSummary>(modules: M[], lectures: T[]) {
  return inSyllabusOrder(modules).map(module => ({
    ...module, lectures: inSyllabusOrder(lectures.filter(lecture => lecture.moduleId === module.id)),
  }))
}

/** How a lecture in a learner's outline can be opened: it is open to them, locked content, or announced and coming soon. */
export type LectureAccess = 'open' | 'locked' | 'upcoming'

/**
 * A learning's outline as the learner sees it: the modules and lectures they can open, its locked modules and lectures
 * (`LearningOverview.locked`), which they see without opening, and the lectures announced but not published yet
 * (`LearningOverview.upcoming`), which they see as coming soon. Each lecture says how it can be opened (`access`).
 */
export function learnerOutline({ modules, lectures, locked, upcoming }: LearningOverview) {
  const closed = (access: LectureAccess) => (lecture: LectureSummary) => ({ ...lecture, completed: false, started: false, access })
  return {
    modules: [...modules, ...locked?.modules ?? []],
    lectures: [
      ...lectures.map(lecture => ({ ...lecture, access: 'open' as LectureAccess })),
      ...(locked?.lectures ?? []).map(closed('locked')),
      ...upcoming.map(closed('upcoming')),
    ],
  }
}

/** The first lecture the learner has not finished; undefined when none is left. */
export const nextLecture = ({ modules, lectures }: LearningOverview) => syllabusModules(modules, lectures).flatMap(module => module.lectures).find(lecture => !lecture.completed)

/** Where a learning read whole is. */
export const placeOf = ({ id, title, collectionId, collectionTitle, alone }: LearningOverview): LearningPlace => ({ id, title, course: { id: collectionId, title: collectionTitle }, alone })
