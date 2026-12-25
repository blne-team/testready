import type { CollectionDetail, CollectionList, Course, CourseFilter, CourseList, CoursePage, FoundLecture, LearnerExam, LearnerMaterial, LearnerSet, LearningPlace, ManagedCollection, StudiedLearning } from '@testready/shared'
import type { Translate } from '@/i18n/store'
import type { Crumb } from '@/ui/page/PageTrail.vue'
import { about, type List } from '../requests/data'
import type { withQuery } from '../requests/http'

const [progress, courses, library, reach, teaching] = [about('progress'), about('courses'), about('library'), about('reach'), about('teaching')]

/** Courses and what is in them, each a list the same filter keeps to a course, a subject, one's Home or words in the title. */
const lists = {
  courses: query => courses.list<Course, CourseList>('/courses', query), paths: query => courses.list<StudiedLearning>('/learnings', query), lectures: query => library.list<FoundLecture>('/lectures', query),
  sets: query => progress.list<LearnerSet>('/practice/sets', query), exams: query => progress.list<LearnerExam>('/practice/exams', query), materials: query => library.list<LearnerMaterial>('/materials', query),
} satisfies Record<string, (query: Parameters<typeof withQuery>[1]) => List<unknown>>
export type ListKind = keyof typeof lists
export const listKinds = Object.keys(lists) as ListKind[]

/** List `kind`, within `filter`. */
export const courseList = <Kind extends ListKind>(kind: Kind, { home, ...filter }: CourseFilter = {}) => lists[kind]({ ...filter, home: home ? 1 : undefined }) as ReturnType<typeof lists[Kind]>

const path = (id: string) => `/courses/${encodeURIComponent(id)}`
/** It has the course's exams, one of which may be running. */
export const coursePage = (id: string) => progress.one<CoursePage>(path(id))
/** Puts a course on the person's Home, or takes it off. */
export const showOnHome = (id: string, shown: boolean, signal: AbortSignal) => reach.send<{ course: Course }>(`${path(id)}/home`, signal, 'PUT', { shown })

/** The courses someone prepares or manages, and one of them. */
export const preparedCourses = () => teaching.list<ManagedCollection, CollectionList>('/collections')
export const preparedCourse = (id: string) => teaching.one<{ collection: CollectionDetail }>(`/collections/${encodeURIComponent(id)}`)

/** The page of a learning: its course's, when it is the only path there. */
export const learningPage = ({ id, course, alone }: LearningPlace) => alone ? { name: 'course', params: { courseId: course.id } } : { name: 'learning', params: { learningId: id } }
/** The places above something in learning `place`, from Explore down to the learning. */
export const learningTrail = (place: LearningPlace, t: Translate): Crumb[] => [
  { to: { name: 'explore' }, label: t('navExplore') }, { to: { name: 'course', params: { courseId: place.course.id } }, label: place.course.title },
  ...place.alone ? [] : [{ to: learningPage(place), label: place.title }],
]
