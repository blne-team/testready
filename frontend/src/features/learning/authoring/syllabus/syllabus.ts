import type { AuthoredLecture, LectureInput, SyllabusChange, SyllabusOrder } from '@testready/shared'
import { syllabusModules } from '../../overview/outline'

const syllabusOrder = ({ modules, lectures }: SyllabusChange): SyllabusOrder => ({
  modules: syllabusModules(modules, lectures).map(({ id, revision, lectures }) => ({ id, revision, lectures: lectures.map(({ id, revision }) => ({ id, revision })) })),
})

/** Where a part of a syllabus stands, from 0: a module among the modules, or a lecture in the module it names. */
export interface Spot { module?: string; index: number }
const rowsAt = ({ modules }: SyllabusOrder, module: string | undefined): { id: string }[] | undefined => module === undefined ? modules : modules.find(({ id }) => id === module)?.lectures

export function spotOf({ modules, lectures }: SyllabusChange, id: string): Spot | undefined {
  const module = lectures.find(lecture => lecture.id === id)?.moduleId
  const index = rowsAt(syllabusOrder({ modules, lectures }), module)?.findIndex(row => row.id === id) ?? -1
  return index < 0 ? undefined : { ...module !== undefined && { module }, index }
}

/** The order once part `id` stands at `spot`; none when the part or the module is no longer there. */
export function movedTo(syllabus: SyllabusChange, id: string, spot: Spot): SyllabusOrder | undefined {
  const order = syllabusOrder(syllabus)
  const from = spotOf(syllabus, id)
  const [source, target] = [from && rowsAt(order, from.module), rowsAt(order, spot.module)]
  if (!from || !source || !target) return undefined
  target.splice(spot.index, 0, ...source.splice(from.index, 1))
  return order
}

/** What a save of a lecture's details sends of them; what it leaves out would be lost. */
export const lectureInput = ({ title, objectives, references, practice, announced = false }: AuthoredLecture): LectureInput => ({ title, objectives, references, practice, announced })
