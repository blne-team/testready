import type { AttemptSource } from '@testready/shared'
import type { RouteLocationRaw } from 'vue-router'
import type { TextKey } from '@/i18n/messages'

type Of<Kind extends AttemptSource['kind']> = Extract<AttemptSource, { kind: Kind }>
/** A place above an attempt, named by the interface (`key`) or by the content (`title`). */
type Place = { to: RouteLocationRaw } & ({ key: TextKey } | { title: string })
interface SourceView<Source> {
  /** What the learner calls such an attempt. */
  label: (source: Source) => TextKey
  /** The places above it, from its area's page to where its questions come from. `title` is that source's name. */
  above: (source: Source, title: string) => Place[]
  /** The source has no page of its own, so the attempt itself carries its name. */
  named?: (source: Source) => boolean
}
const modes = { sequential: 'practiceModeSequential', random: 'practiceModeRandom', mistakes: 'practiceModeMistakes' } as const satisfies Record<Of<'set'>['mode'], TextKey>

const learnings: Place = { to: { name: 'learnings' }, key: 'learningPlural' }
const learningAt = (learningId: string, title: string): Place => ({ to: { name: 'learning', params: { learningId } }, title })

/** How each kind of attempt shows itself. */
const views: { [Kind in AttemptSource['kind']]: SourceView<Of<Kind>> } = {
  set: { label: ({ mode }) => modes[mode], above: ({ set }, title) => [{ to: { name: 'practice' }, key: 'savedPracticeTitle' }, { to: { name: 'practice-set', params: { setId: set.setId } }, title }] },
  checkpoint: {
    label: () => 'practiceModeCheckpoint',
    above: ({ lecture }) => lecture ? [learnings, learningAt(lecture.learning.id, lecture.learning.title), { to: { name: 'lecture', params: { learningId: lecture.learning.id, lectureId: lecture.id } }, title: lecture.title }]
      : [{ to: { name: 'records' }, key: 'learningRecords' }],
    named: ({ lecture }) => !lecture,
  },
  mistakes: { label: () => 'practiceModeMistakes', above: ({ learningId }, title) => [learnings, learningAt(learningId, title)] },
  exam: { label: () => 'examMode', above: () => [{ to: { name: 'exams' }, key: 'navExams' }], named: () => true },
}
const viewOf = <Kind extends AttemptSource['kind']>(source: Of<Kind>) => views[source.kind as Kind] as unknown as SourceView<Of<Kind>>
export const sourceLabel = (source: AttemptSource) => viewOf(source).label(source)
export const placesAbove = (source: AttemptSource, title: string) => viewOf(source).above(source, title)
export const namedItself = (source: AttemptSource) => viewOf(source).named?.(source) ?? false
