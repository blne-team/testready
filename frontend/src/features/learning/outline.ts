import type { LearningOverview, LectureSummary, ModuleSummary } from '@testready/shared'

export function inSyllabusOrder<T extends { position: number; id: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

/** Each module in syllabus order with its lectures in order. */
export function syllabusModules<M extends ModuleSummary, T extends LectureSummary>(modules: M[], lectures: T[]) {
  return inSyllabusOrder(modules).map(module => ({
    ...module, lectures: inSyllabusOrder(lectures.filter(lecture => lecture.moduleId === module.id)),
  }))
}

/**
 * A learning's outline as the learner sees it: the modules and lectures they can open, and its paid modules and lectures
 * (`LearningOverview.paid`), which they see without opening. Each lecture says whether it is `paid`.
 */
export function learnerOutline({ modules, lectures, paid }: LearningOverview) {
  return {
    modules: [...modules, ...paid?.modules ?? []],
    lectures: [
      ...lectures.map(lecture => ({ ...lecture, paid: false })),
      ...(paid?.lectures ?? []).map(lecture => ({ ...lecture, completed: false, started: false, paid: true })),
    ],
  }
}
