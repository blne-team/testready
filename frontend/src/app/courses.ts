import type { Course, CourseFilter, CourseList, CoursePage, FoundLecture, ItemPage, LearnerExam, LearnerMaterial, LearnerSet, LearningPlace, StudiedLearning } from '@testready/shared'
import type { Translate } from '@/i18n/store'
import type { Crumb } from '@/ui/PageTrail.vue'
import { withQuery } from './http'
import { orgRequest } from './organization'

/** Courses and what is in them, each a list the same filter keeps to a course, a subject, one's Home or words in the title. */
const lists = { courses: '/courses', paths: '/learnings', lectures: '/lectures', sets: '/practice/sets', exams: '/practice/exams', materials: '/materials' } as const
export type ListKind = keyof typeof lists
interface Listed { courses: Course; paths: StudiedLearning; lectures: FoundLecture; sets: LearnerSet; exams: LearnerExam; materials: LearnerMaterial }
type ListPage<Kind extends ListKind> = Kind extends 'courses' ? CourseList : ItemPage<Listed[Kind]>
export const listKinds = Object.keys(lists) as ListKind[]

/** Reads list `kind` a page at a time, within `filter`. */
export const readList = <Kind extends ListKind>(kind: Kind, { home, ...filter }: CourseFilter = {}) => (cursor: string | null, signal: AbortSignal) =>
  orgRequest<ListPage<Kind>>(withQuery(lists[kind], { ...filter, home: home ? 1 : undefined, cursor }), signal)

const path = (id: string) => `/courses/${encodeURIComponent(id)}`
export const readCourse = (id: string, signal: AbortSignal) => orgRequest<CoursePage>(path(id), signal)
/** Puts a course on the person's Home, or takes it off. */
export const showOnHome = (id: string, shown: boolean, signal: AbortSignal) => orgRequest<{ course: Course }>(`${path(id)}/home`, signal, 'PUT', { shown })

/** The page of a learning: its course's, when it is the only path there. */
export const learningPage = ({ id, course, alone }: LearningPlace) => alone ? { name: 'course', params: { courseId: course.id } } : { name: 'learning', params: { learningId: id } }
/** The places above something in learning `place`, from Explore down to the learning. */
export const learningTrail = (place: LearningPlace, t: Translate): Crumb[] => [
  { to: { name: 'explore' }, label: t('navExplore') }, { to: { name: 'course', params: { courseId: place.course.id } }, label: place.course.title },
  ...place.alone ? [] : [{ to: learningPage(place), label: place.title }],
]
