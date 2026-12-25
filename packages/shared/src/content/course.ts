/** A course as someone finds it (design/platform/courses.md). What `courses.ts` answers and Home are made of. */

/** Home shows at most `home` courses of each kind, and Explore a page of `page`. The names of subjects and what is searched for are bounded in characters. */
export const courseLimits = { subjects: 50, subjectName: 60, home: 6, page: 24, queryChars: 100 } as const

/** One of an organization's subjects (`OrganizationSettings['subjects']`). */
export interface Subject { id: string; name: string }

/** A subject with how many courses it has for this person; the courses without one come last, under a null subject. */
export interface SubjectCourses { subject: Subject | null; courses: number }

/**
 * A course as someone finds it. `opens` says how much of it they may study: all of it (`whole`), some of it (`part`), or
 * nothing, when they may only know of it (`none`). The counts are of what they would find in it.
 */
export interface Course {
  id: string
  title: string
  summary: string
  subject: Subject | null
  opens: 'whole' | 'part' | 'none'
  /** What its staff say to someone it does not open for as a whole; null for the others. */
  note: string | null
  counts: { lectures: number; sets: number; exams: number; materials: number }
  /** How many of its lectures the person finished. */
  completed: number
  /** Whether it is on their Home. */
  home: boolean
  /** The lecture whose board is its picture; null where none opens. */
  cover: string | null
}
/** A course given to someone who has not begun it, and the group it came through; null when it was given to them alone. */
export interface GivenCourse extends Course { group: string | null }

/** Where a learning is: its course, and whether it is that course's only path, whose page is then the course's. */
export interface LearningPlace { id: string; title: string; course: { id: string; title: string }; alone: boolean }

/** Content a learner may know of and cannot open: lists show it as locked, with the note its course's staff wrote on how to get access. */
export interface LockedContent { note: string }
