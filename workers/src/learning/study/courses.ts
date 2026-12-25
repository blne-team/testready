import { courseLimits, pageLimits, type Course, type CourseList, type FoundLecture, type GivenCourse, type ItemPage, type LearnerHome, type SubjectCourses } from '@testready/shared'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { courseFields, courseFrom, courseOf, courseTables, found, lectures, lectureViewed, subjects, within, type CourseRow, type Within } from '../../catalog/courses'
import { pageOf } from '../../platform/web/http'
import { sortCursorOf, type SortCursor } from '../../platform/web/request'

const from = `${courseFrom} LEFT JOIN ${subjects} subject ON subject.id = c.subject_id`
/** A list goes by subject, in the organization's order with those in none last, then by title. */
const order = ['subject.position IS NULL', 'IFNULL(subject.position, 0)', 'c.title COLLATE NOCASE', 'c.id']
const lectureOrder = ['c.title COLLATE NOCASE', 'c.id', "json_extract(g.publication, '$.title') COLLATE NOCASE", 'g.id', "json_extract(shelf.publication, '$.position')", 'shelf.id', "json_extract(l.publication, '$.position')", 'l.id']

/** The courses a person can reach, and those on their Home. */
export class Courses extends ScopedRepository {
  /** How many courses there are for them in each subject. */
  private bySubject() {
    return this.prepare(`${withMe}, ${courseTables} SELECT iif(subject.id IS NULL, NULL, json_object('id', subject.id, 'name', subject.name)) AS subject, COUNT(*) AS courses ${from}
      GROUP BY subject.id ORDER BY subject.position IS NULL, subject.position`)
  }

  async list(cursor: SortCursor | null, filter: Within): Promise<CourseList> {
    const after = cursor ?? []
    const only = within(filter, 'c.id', 'c.title', 3 + after.length)
    const [found, counted] = await this.db.batch([
      this.prepare(`${withMe}, ${courseTables} SELECT ${courseFields}, subject.position ${from} WHERE ${only.sql} AND ${cursor ? `(${order.join(', ')}) > (?3, ?4, ?5, ?6)` : '1'}
        ORDER BY ${order.join(', ')} LIMIT ${courseLimits.page + 1}`, ...after, ...only.args),
      ...cursor ? [] : [this.bySubject()],
    ])
    const { page, last } = pageOf(found!.results as (CourseRow & { position: number | null })[], courseLimits.page)
    return {
      items: page.map(({ position: _position, ...row }) => courseOf(row)),
      nextCursor: last ? sortCursorOf(last.position === null ? 1 : 0, last.position ?? 0, last.title, last.id) : null,
      ...counted && { subjects: subjectsOf(counted.results as SubjectRow[]) },
    }
  }

  async course(id: string): Promise<Course | null> {
    const row = await this.prepare(`${withMe}, ${courseTables} SELECT ${courseFields} ${courseFrom} WHERE courses.id = ?3`, id).first<CourseRow>()
    return row && courseOf(row)
  }

  /** The courses on the member's Home: those given to them and not begun, the others with the last used first, and the subjects there are to look in. */
  async home(): Promise<Pick<LearnerHome, 'given' | 'courses' | 'total' | 'subjects'>> {
    const [home, counted] = await this.db.batch([
      this.prepare(`${withMe}, ${courseTables} SELECT ${courseFields}, (SELECT name FROM groups WHERE organization_id = ?1 AND id = courses.through) AS "group", courses.fresh, courses.total
        FROM (SELECT *, COUNT(*) OVER () AS total, ROW_NUMBER() OVER (PARTITION BY fresh ORDER BY used DESC, id) AS place
          FROM (SELECT *, given AND studied IS NULL AND chosen_at IS NULL AS fresh, MAX(IFNULL(studied, 0), IFNULL(chosen_at, 0)) AS used FROM courses WHERE home)) courses
          JOIN collections c ON c.organization_id = ?1 AND c.id = courses.id
        WHERE courses.place <= ${courseLimits.home} ORDER BY courses.fresh, courses.place`),
      this.bySubject(),
    ])
    const rows = home!.results as (CourseRow & { group: string | null; fresh: number; total: number })[]
    const read = rows.map(({ group, fresh, total, ...row }) => ({ course: courseOf(row), group, fresh: fresh === 1, total }))
    return {
      given: read.filter(({ fresh }) => fresh).map(({ course, group }): GivenCourse => ({ ...course, group })), courses: read.filter(({ fresh }) => !fresh).map(({ course }) => course),
      total: read[0]?.total ?? 0, subjects: subjectsOf(counted!.results as SubjectRow[]),
    }
  }

  /** A page of the lectures within `filter` that the member may know of, by course, path and syllabus. */
  async lectures(cursor: SortCursor | null, filter: Within): Promise<ItemPage<FoundLecture>> {
    const after = cursor ?? []
    const title = "json_extract(l.publication, '$.title')"
    const only = within(filter, 'c.id', title, 3 + after.length)
    type Row = { id: string; title: string; learning: string; course: string; opens: number; sort: string }
    const { results } = await this.prepare(`${withMe}, ${courseTables} SELECT l.id, ${title} AS title, json_object('id', g.id, 'title', json_extract(g.publication, '$.title')) AS learning,
        json_object('id', c.id, 'title', c.title) AS course, ${lectureViewed} AS opens, json_array(${lectureOrder.map(column => column.replace(' COLLATE NOCASE', '')).join(', ')}) AS sort
      FROM courses CROSS JOIN collections c ON c.organization_id = ?1 AND c.id = courses.id CROSS JOIN ${lectures('courses.id').slice('FROM '.length)} AND ${only.sql} AND ${found('l.id', 'learning.view')}
        AND ${cursor ? `(${lectureOrder.join(', ')}) > (${lectureOrder.map((_, index) => `?${index + 3}`).join(', ')})` : '1'}
      ORDER BY ${lectureOrder.join(', ')} LIMIT ${pageLimits.foundLectures + 1}`, ...after, ...only.args).all<Row>()
    const { page, last } = pageOf(results, pageLimits.foundLectures)
    return {
      items: page.map(({ id, title: named, learning, course, opens }) => ({ id, title: named, learning: JSON.parse(learning), course: JSON.parse(course), opens: opens === 1 })),
      nextCursor: last ? sortCursorOf(...JSON.parse(last.sort) as SortCursor) : null,
    }
  }

  /** Puts a course that opens for the member on their Home, or takes it off; null when it does not open for them. */
  async setHome(id: string, shown: boolean): Promise<Course | null> {
    await this.prepare(`${withMe}, ${courseTables} INSERT INTO home_courses (organization_id, member_id, collection_id, shown, chosen_at) SELECT ?1, ${me}, id, ?4, ?5 FROM courses WHERE id = ?3 AND opens > 0
      ON CONFLICT (organization_id, member_id, collection_id) DO UPDATE SET shown = excluded.shown, chosen_at = excluded.chosen_at`, id, Number(shown), Date.now()).run()
    const course = await this.course(id)
    return course && course.opens !== 'none' ? course : null
  }
}

type SubjectRow = { subject: string | null; courses: number }
const subjectsOf = (rows: SubjectRow[]): SubjectCourses[] => rows.map(({ subject, courses }) => ({ subject: subject === null ? null : JSON.parse(subject), courses }))
