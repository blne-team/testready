import type { AttemptSource } from '@testready/shared'
import { learningTrail } from '@/app/content/courses'
import type { TextKey } from '@/i18n/messages'
import type { Translate } from '@/i18n/store'
import type { Crumb } from '@/ui/page/PageTrail.vue'

type Of<Kind extends AttemptSource['kind']> = Extract<AttemptSource, { kind: Kind }>
interface SourceView<Source> {
  /** What the learner calls such an attempt. */
  label: (source: Source) => TextKey
  /** The places above it, from its area's page to where its questions come from. `title` is that source's name. */
  above: (source: Source, title: string, t: Translate) => Crumb[]
  /** The source has no page of its own, so the attempt itself carries its name. */
  named?: (source: Source) => boolean
}
const modes = { sequential: 'practiceModeSequential', random: 'practiceModeRandom', mistakes: 'practiceModeMistakes' } as const satisfies Record<Of<'set'>['mode'], TextKey>

/** How each kind of attempt shows itself. */
const views: { [Kind in AttemptSource['kind']]: SourceView<Of<Kind>> } = {
  set: { label: ({ mode }) => modes[mode], above: ({ set }, title, t) => [{ to: { name: 'practice' }, label: t('savedPracticeTitle') }, { to: { name: 'practice-set', params: { setId: set.setId } }, label: title }] },
  checkpoint: {
    label: () => 'practiceModeCheckpoint',
    above: ({ lecture }, _title, t) => lecture ? [...learningTrail(lecture.learning, t), { to: { name: 'lecture', params: { learningId: lecture.learning.id, lectureId: lecture.id } }, label: lecture.title }]
      : [{ to: { name: 'records' }, label: t('learningRecords') }],
    named: ({ lecture }) => !lecture,
  },
  mistakes: { label: () => 'practiceModeMistakes', above: ({ learning }, _title, t) => learning ? learningTrail(learning, t) : [{ to: { name: 'records' }, label: t('learningRecords') }], named: ({ learning }) => !learning },
  exam: { label: () => 'examMode', above: (_source, _title, t) => [{ to: { name: 'exams' }, label: t('navExams') }], named: () => true },
}
const viewOf = <Kind extends AttemptSource['kind']>(source: Of<Kind>) => views[source.kind as Kind] as unknown as SourceView<Of<Kind>>
export const sourceLabel = (source: AttemptSource) => viewOf(source).label(source)
export const placesAbove = (source: AttemptSource, title: string, t: Translate) => viewOf(source).above(source, title, t)
export const namedItself = (source: AttemptSource) => viewOf(source).named?.(source) ?? false
