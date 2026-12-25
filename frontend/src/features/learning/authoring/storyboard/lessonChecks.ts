import type { LessonCheckCode } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** What each of a lesson's checks says to its author. */
export const lessonCheckText: Record<LessonCheckCode, TextKey> = {
  regions_overlap: 'lessonCheckRegionsOverlap',
  objects_overlap: 'lessonCheckObjectsOverlap',
  object_unused: 'lessonCheckObjectUnused',
  crowded_moment: 'lessonCheckCrowded',
  still_narration: 'lessonCheckStill',
  text_repeats_voice: 'lessonCheckRepeats',
  text_brief: 'lessonCheckBrief',
  answer_shown: 'lessonCheckAnswerShown',
}
