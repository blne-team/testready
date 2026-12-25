import { computed } from 'vue'
import type { LearningDraft, LectureDraft, PublishedLearning } from '@testready/shared'
import { preparedCourse } from '@/app/content/courses'
import { useKept, useRead } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import type { Crumb } from '@/ui/page/PageTrail.vue'
import { authoring } from '../api'

/** A learning with everything its author works on. `take` puts what a save answered in its place. */
export function useWorkspace(learningId: string) {
  const kept = useKept()
  return {
    ...useRead(() => authoring.workspace(learningId)),
    take: (parts: Partial<PublishedLearning>) => kept.amend(authoring.workspace(learningId), now => ({ ...now, ...parts })),
  }
}

/** A lecture's draft with its whole lesson. */
export function useLectureDraft(lectureId: string) {
  const kept = useKept()
  return {
    ...useRead(() => authoring.lecture(lectureId)),
    change: (part: Partial<LectureDraft>) => kept.amend(authoring.lecture(lectureId), now => ({ ...now, ...part })),
  }
}

/** The places above a learning: the course it is prepared in, or, for one of the person's own, their Home. */
export function useTrail(learning: () => LearningDraft | undefined) {
  const i18n = useI18nStore()
  const course = computed(() => learning()?.owned === false ? learning()!.collectionId : undefined)
  const { value } = useRead(() => course.value ? preparedCourse(course.value) : null)
  return computed((): Crumb[] => {
    if (learning()?.owned) return [{ to: { name: 'home' }, label: i18n.t('navHome') }]
    const name = value.value?.collection.title
    return [{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }, ...name ? [{ to: { name: 'teach-course', params: { courseId: course.value!, tab: 'lessons' } }, label: name }] : []]
  })
}
