import type { LectureSummary, ModuleSummary } from '@testready/shared'

export function inSyllabusOrder<T extends { position: number; id: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

/** Each module in syllabus order with its lectures in order. */
export function syllabusModules<M extends ModuleSummary, T extends LectureSummary>(modules: M[], lectures: T[]) {
  return inSyllabusOrder(modules).map(module => ({
    ...module, lectures: inSyllabusOrder(lectures.filter(lecture => lecture.moduleId === module.id)),
  }))
}
