import type { ItemPage } from './authored.ts'
import type { Course, SubjectCourses } from './course.ts'
import type { LearningOverview, StudiedLearning } from './learning.ts'
import type { LearnerMaterial } from './material.ts'
import type { LearnerExam, LearnerSet } from '../questions/practice.ts'

/**
 * What Explore and a course's page read (design/platform/courses.md). A course is a collection: its learnings are its
 * learning paths, beside its practice sets, exams and study materials.
 */

/**
 * What narrows a list of courses, or of what is in them (`GET …/courses`, `…/learnings`, `…/lectures`, `…/practice/sets`,
 * `…/practice/exams` and `…/materials`): one course, one subject (`noSubject` for the courses in none), those on the person's Home, and
 * words in the title.
 */
export interface CourseFilter { course?: string; subject?: string; home?: boolean; q?: string }
export const noSubject = 'none'

/** `GET …/courses`: a page of courses, by subject and title. The first page also has the subjects, with all there is in each. */
export interface CourseList extends ItemPage<Course> { subjects?: SubjectCourses[] }

/** `GET …/lectures`: a lecture found by its title. */
export interface FoundLecture { id: string; title: string; learning: { id: string; title: string }; course: { id: string; title: string }; opens: boolean }

/** `GET …/courses/:id`: a course as its page opens. `path` is its learning whole, when that is the only one it has. */
export interface CoursePage {
  course: Course
  paths: ItemPage<StudiedLearning>
  path: LearningOverview | null
  sets: ItemPage<LearnerSet>
  exams: ItemPage<LearnerExam>
  materials: ItemPage<LearnerMaterial>
}
