import type { AttemptSource } from '@testready/shared'
import type { RouteLocationRaw } from 'vue-router'
import type { TextKey } from '@/i18n/messages'

type Of<Kind extends AttemptSource['kind']> = Extract<AttemptSource, { kind: Kind }>
interface SourceView<Source> {
  /** What the learner calls such an attempt. */
  label: (source: Source) => TextKey
  /** Where its questions come from, which the attempt leads back to, and what that place is called. */
  place: (source: Source) => { to: RouteLocationRaw; label: TextKey }
}
const modes = { sequential: 'practiceModeSequential', random: 'practiceModeRandom', mistakes: 'practiceModeMistakes' } as const satisfies Record<Of<'set'>['mode'], TextKey>

/** How each kind of attempt shows itself. */
const views: { [Kind in AttemptSource['kind']]: SourceView<Of<Kind>> } = {
  set: { label: ({ mode }) => modes[mode], place: ({ set }) => ({ to: { name: 'practice-set', params: { setId: set.setId } }, label: 'savedPracticeTitle' }) },
  checkpoint: {
    label: () => 'practiceModeCheckpoint',
    place: ({ lecture }) => lecture ? { to: { name: 'lecture', params: { learningId: lecture.learningId, lectureId: lecture.id } }, label: 'learningLectureColumn' }
      : { to: { name: 'records' }, label: 'learningRecords' },
  },
  mistakes: { label: () => 'practiceModeMistakes', place: ({ learningId }) => ({ to: { name: 'learning-mistakes', params: { learningId } }, label: 'learningMistakesTitle' }) },
  exam: { label: () => 'examMode', place: () => ({ to: { name: 'exams' }, label: 'navExams' }) },
}
const viewOf = <Kind extends AttemptSource['kind']>(source: Of<Kind>) => views[source.kind as Kind] as unknown as SourceView<Of<Kind>>
export const sourceLabel = (source: AttemptSource) => viewOf(source).label(source)
export const sourcePlace = (source: AttemptSource) => viewOf(source).place(source)
