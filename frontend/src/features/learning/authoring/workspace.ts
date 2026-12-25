import { computed } from 'vue'
import { useQuery, useQueryCache } from '@pinia/colada'
import type { LearningDraft, LearningWorkspace, LectureDraft, PublishedLearning } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery } from '@/app/queries'
import { useI18nStore } from '@/i18n/store'
import type { Crumb } from '@/ui/PageTrail.vue'
import { authoring } from './api'

/** The cache of what the pages of Teach read, each under a key that begins with `teach`. */
export function useTeachCache() {
  const organization = useOrganization()
  const queries = useQueryCache()
  const key = (...rest: string[]) => organizationKey(organization.current?.organization.id, ['teach', ...rest])
  return {
    key,
    /** Changes what was read under `at`, when it was. A read still under way began before the change, so it no longer counts. */
    change<T>(at: string[], change: (now: T) => T) {
      const now = queries.getQueryData<T>(key(...at))
      if (now === undefined) return
      queries.cancelQueries({ key: key(...at), exact: true })
      queries.setQueryData<T>(key(...at), change(now))
    },
    /** What pages not shown now have read is read again when they open; the page that saved has its answer. */
    renewOthers: () => void queries.invalidateQueries({ key: key(), active: false }),
    /** Something is gone, once the page that showed it is left: every page reads again. */
    renew: () => void queries.invalidateQueries({ key: key() }),
  }
}

/** A learning with everything its author works on. `take` puts what a save answered in its place. */
export function useWorkspace(learningId: string) {
  const cache = useTeachCache()
  return {
    ...useOrganizationQuery<LearningWorkspace>(['teach', 'learning', learningId], signal => authoring.workspace(learningId, signal)),
    take(parts: Partial<PublishedLearning>) {
      cache.renewOthers()
      cache.change<LearningWorkspace>(['learning', learningId], now => ({ ...now, ...parts }))
    },
  }
}

/** A lecture's draft with its whole lesson. */
export function useLectureDraft(lectureId: string) {
  const cache = useTeachCache()
  return {
    ...useOrganizationQuery<LectureDraft>(['teach', 'lecture', lectureId], signal => authoring.lecture(lectureId, signal)),
    change: (part: Partial<LectureDraft>) => cache.change<LectureDraft>(['lecture', lectureId], now => ({ ...now, ...part })),
  }
}

/** The places above a learning: the course it is prepared in, or, for one of the person's own, their Home. */
export function useTrail(learning: () => LearningDraft | undefined) {
  const i18n = useI18nStore()
  const cache = useTeachCache()
  const course = computed(() => learning()?.owned === false ? learning()!.collectionId : undefined)
  const { data } = useQuery({ key: () => cache.key('course', course.value ?? ''), enabled: () => !!course.value, query: ({ signal }) => authoring.course(course.value!, signal) })
  return computed((): Crumb[] => {
    if (learning()?.owned) return [{ to: { name: 'home' }, label: i18n.t('navHome') }]
    const name = data.value?.collection.title
    return [{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }, ...name ? [{ to: { name: 'teach-course', params: { courseId: course.value!, tab: 'lessons' } }, label: name }] : []]
  })
}
