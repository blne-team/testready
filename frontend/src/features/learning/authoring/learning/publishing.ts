import type { ContentState, LastChange, LearningWorkspace, PublishedPart } from '@testready/shared'
import { syllabusModules } from '../../overview/outline'

/** A part of a learning that learners do not see as it is now. */
export interface ChangedPart extends PublishedPart {
  /** The guide and its learning have one id, so a part is known by both. */
  key: string
  /** A module's or a lecture's name. */
  title: string
  state: ContentState
  changed: LastChange | null
  /** A lecture without a lesson cannot go live. */
  ready: boolean
  /** The parts learners reach it through that were never published: without them nobody would find it. */
  needs: string[]
  /** The module a lecture is in, where that is not listed itself. */
  within?: string
}

/** What changed in a learning since it was published, in the order of its syllabus. */
export function changedParts({ learning, guide, modules, lectures }: Pick<LearningWorkspace, 'learning' | 'guide' | 'modules' | 'lectures'>): ChangedPart[] {
  const part = (kind: PublishedPart['kind'], id: string, item: { title?: string; revision: number; state: ContentState; changed: LastChange | null }, above: ChangedPart[] = [], ready = true): ChangedPart =>
    ({ kind, id, key: `${kind}:${id}`, title: item.title ?? '', revision: item.revision, state: item.state, changed: item.changed, ready, needs: above.filter(({ state }) => state === 'draft').map(({ key }) => key) })
  const whole = part('learning', learning.id, learning)
  return [
    whole, ...guide ? [part('guide', learning.id, guide)] : [],
    ...syllabusModules(modules, lectures).flatMap(module => {
      const shelf = part('module', module.id, module, [whole])
      return [shelf, ...module.lectures.map(lecture => ({ ...part('lecture', lecture.id, lecture, [whole, shelf], lecture.pages > 0), ...module.state === 'published' && { within: module.title } }))]
    }),
  ].filter(({ state }) => state !== 'published')
}

/** The keys chosen once `part` is taken in, with what learners reach it through, or left out, with what is reached through it. */
export function chosenWith(parts: readonly ChangedPart[], chosen: ReadonlySet<string>, part: ChangedPart, taken: boolean): Set<string> {
  if (taken) return new Set([...chosen, part.key, ...part.needs])
  const without = new Set([part.key, ...parts.filter(({ needs }) => needs.includes(part.key)).map(({ key }) => key)])
  return new Set([...chosen].filter(key => !without.has(key)))
}
