import { computed } from 'vue'
import { preparedCourse } from '@/app/content/courses'
import { useRead } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'

/** The course something is in, as its own page reads it, and the places above that something. Until the course's name is read it is called a course. */
export function useCourseTrail(courseId: string, tab: 'questions' | 'exams' | 'materials') {
  const i18n = useI18nStore()
  const read = useRead(() => preparedCourse(courseId))
  const course = computed(() => read.value.value?.collection)
  const trail = computed(() => [
    { to: { name: 'teaching' }, label: i18n.t('teachCourses') },
    { to: { name: 'teach-course', params: { courseId, tab } }, label: course.value?.title ?? i18n.t('placeCollection') },
  ])
  return { read, course, trail }
}
