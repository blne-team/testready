import type { LectureSummary, ModuleSummary } from '@testready/shared'

export function inSyllabusOrder<T extends { position: number; id: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

export function syllabusLectures<T extends LectureSummary>(modules: ModuleSummary[], lectures: T[]) {
  return syllabusModules(modules, lectures).flatMap(module => module.lectures)
}

export function syllabusModules<T extends LectureSummary>(modules: ModuleSummary[], lectures: T[]) {
  return inSyllabusOrder(modules).map(module => ({
    ...module, lectures: inSyllabusOrder(lectures.filter(lecture => lecture.moduleId === module.id)),
  }))
}
