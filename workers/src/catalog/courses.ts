import { courseLimits, noSubject, type Course, type LearningPlace } from '@testready/shared'
import { me, withMe } from '../access/repository'
import { givenTo, heldAt, holdings } from '../access/rule'
import type { RequestContext } from '../platform/http'
import { idField, parseValue, trimmedField } from '../platform/request'
import { newestRelease } from './releases'

/**
 * A course as one person finds it, in SQL (design/platform/courses.md): how much of it opens for them, whether it is on
 * their Home, and what they would find in it. A course is a collection. Everything that lists courses, or what is in them,
 * reads this and nothing else. ?1 is the organization and ?2 the session, and a statement begins with `withMe`.
 */

/** The organization's subjects as rows of (id, name, position), for a FROM. */
export const subjects = `(SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.name') AS name, key AS position
  FROM organization_settings settings, json_each(settings.subjects) WHERE settings.organization_id = ?1)`

const studying = ['learning.view', 'practice.view'] as const
/** Something published in course `course` (a SQL expression), which does not open as a whole, opens for them. */
const partOpens = (course: string) => `(EXISTS (SELECT 1 ${paths(course)} AND EXISTS (SELECT 1 FROM learning_modules part WHERE part.organization_id = ?1 AND part.learning_id = g.id AND part.published_revision IS NOT NULL AND ${heldAt('learning.view', 'part.id')}))
  OR EXISTS (SELECT 1 ${sets(course)} AND ${heldAt('practice.view', 'd.id')}) OR EXISTS (SELECT 1 ${exams(course)} AND ${heldAt('practice.view', 'e.id')}))`

/**
 * What is published in course `course` (a SQL expression), for a FROM: its learnings `g`, the lectures `l` in them, its practice sets `d` with their newest release `r`,
 * and its exams `e`. Each begins at the course: SQLite, which keeps no statistics here, would read the whole organization's, so the
 * indexes are named and CROSS JOIN keeps the order.
 */
const paths = (course: string) => `FROM learnings g INDEXED BY learnings_collection WHERE g.organization_id = ?1 AND g.collection_id = ${course} AND g.owner_id IS NULL AND g.published_revision IS NOT NULL`
export const lectures = (course: string) => `FROM learnings g INDEXED BY learnings_collection CROSS JOIN learning_lectures l INDEXED BY learning_lectures_learning ON l.organization_id = ?1 AND l.learning_id = g.id AND l.published_revision IS NOT NULL
  CROSS JOIN learning_modules shelf ON shelf.organization_id = ?1 AND shelf.id = l.published_module_id AND shelf.published_revision IS NOT NULL
  WHERE g.organization_id = ?1 AND g.collection_id = ${course} AND g.owner_id IS NULL AND g.published_revision IS NOT NULL`
const sets = (course: string) => `FROM practice_sets d INDEXED BY practice_sets_collection CROSS JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND r.exam_only = 0 AND ${newestRelease('r')} WHERE d.organization_id = ?1 AND d.collection_id = ${course}`
const exams = (course: string) => `FROM collection_exams e INDEXED BY collection_exams_collection WHERE e.organization_id = ?1 AND e.collection_id = ${course} AND e.published_revision IS NOT NULL`

/**
 * The tables of a statement about courses, after `withMe`: `courses` has a row for each open course the person may know of.
 * Its `opens` is 2 for a course that opens as a whole, 1 in part and 0 not at all; `views` whether all its lectures open;
 * `home` whether it is on their Home, `studied` when they were last in it, and `given` whether it was given to them in
 * particular, through group `through`.
 *
 * What someone holds is a few rows, read once (`holdings`), and leads to the courses it reaches: an organization's many
 * courses and lectures are never each asked about. What they did is found from their own progress and, in each course,
 * their newest attempt, so none of it is a record to keep. Taking a course off holds until they study in it again.
 */
export const courseTables = `holdings AS MATERIALIZED (${holdings([...studying, 'content.discover'])}),
  offered AS (SELECT held.permission, c.id, held.scope_id IN (c.id, ?1) AS whole FROM holdings held JOIN collections c ON c.organization_id = ?1 AND c.published_at IS NOT NULL AND c.archived_at IS NULL
      AND (held.scope_id = ?1 OR c.id IN (SELECT above.scope_id FROM resource_scopes above WHERE above.organization_id = ?1 AND above.resource_id = held.scope_id))),
  reached AS MATERIALIZED (SELECT id, MAX(permission = 'learning.view' AND whole) AS views, CASE WHEN MAX(permission <> 'content.discover' AND whole) THEN 2
      WHEN MAX(permission <> 'content.discover') AND ${partOpens('offered.id')} THEN 1 WHEN MAX(permission = 'content.discover') THEN 0 END AS opens FROM offered GROUP BY id),
  given AS MATERIALIZED (SELECT place.scope_id AS id, CASE WHEN COUNT(*) = COUNT(held.group_id) THEN MIN(held.group_id) END AS through
    FROM (${givenTo(me, studying)}) held CROSS JOIN resource_scopes place ON place.organization_id = ?1 AND place.resource_id = held.scope_id WHERE place.scope_id IN (SELECT id FROM reached) GROUP BY place.scope_id),
  studied AS MATERIALIZED (SELECT id, MAX(at) AS at FROM (
      SELECT g.collection_id AS id, lp.updated_at AS at FROM lecture_progress lp JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = lp.lecture_id JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
        WHERE lp.organization_id = ?1 AND lp.member_id = ${me}
      UNION ALL SELECT reached.id, (SELECT MAX(a.updated_at) FROM attempts a WHERE a.organization_id = ?1 AND a.member_id = ${me} AND a.collection_id = reached.id) FROM reached)
    WHERE at IS NOT NULL GROUP BY id),
  courses AS MATERIALIZED (SELECT reached.id, reached.opens, reached.views, given.id IS NOT NULL AS given, given.through, studied.at AS studied, chosen.chosen_at,
      reached.opens > 0 AND CASE chosen.shown WHEN 1 THEN 1 WHEN 0 THEN IFNULL(studied.at > chosen.chosen_at, 0) ELSE given.id IS NOT NULL OR studied.at IS NOT NULL END AS home
    FROM reached LEFT JOIN given ON given.id = reached.id LEFT JOIN studied ON studied.id = reached.id
      LEFT JOIN home_courses chosen ON chosen.organization_id = ?1 AND chosen.member_id = ${me} AND chosen.collection_id = reached.id
    WHERE reached.opens IS NOT NULL)`

/** What a list of courses, or of what is in them, keeps to: these courses, one subject, and words in the title. */
export interface Within { courses?: readonly string[]; subject?: string; q?: string }

/** The filter a request names (`CourseFilter`): `course`, `subject`, `home` (1) and `q`, each left out for none. Which courses are on the person's Home is asked here, once. */
export async function courseFilter(c: RequestContext): Promise<Within> {
  const { course, subject, home, q } = c.req.query()
  const { db, organization, session } = c.get('scope')
  const only = course !== undefined ? [parseValue(idField, course)]
    : home === '1' ? (await db.prepare(`${withMe}, ${courseTables} SELECT id FROM courses WHERE home`).bind(organization, session).all<{ id: string }>()).results.map(({ id }) => id) : undefined
  return {
    ...only && { courses: only }, ...subject !== undefined && { subject: subject === noSubject ? noSubject : parseValue(idField, subject) },
    ...q !== undefined && { q: parseValue(trimmedField(courseLimits.queryChars), q) },
  }
}

/** The SQL that keeps what is in collection `c` and called `title` (SQL expressions) within a filter, and its arguments, which begin at `?first`. */
export function within({ courses, subject, q }: Within, c: string, title: string, first: number) {
  const args: string[] = []
  const next = (value: string) => `?${first + args.push(value) - 1}`
  const parts = [
    ...courses ? [`${c} IN (SELECT value FROM json_each(${next(JSON.stringify(courses))}))`] : [],
    ...subject ? [`(SELECT subject.id FROM collections about JOIN ${subjects} subject ON subject.id = about.subject_id WHERE about.organization_id = ?1 AND about.id = ${c}) IS ${subject === noSubject ? 'NULL' : next(subject)}`] : [],
    // SQLite knows the two cases of the Latin letters alone, so other alphabets are looked for as people write them.
    ...q ? [`EXISTS (SELECT 1 FROM json_each(${next(JSON.stringify([q.toLowerCase(), q.toUpperCase(), q.charAt(0).toUpperCase() + q.slice(1).toLowerCase()]))}) form WHERE instr(${title}, form.value) > 0 OR instr(lower(${title}), form.value) > 0)`] : [],
  ]
  return { sql: parts.join(' AND ') || '1', args }
}

/** In a course that opens as a whole everything is there to find; in another, `item` is asked about. */
export const found = (item: string, permission: 'learning.view' | 'practice.view') => `(courses.opens = 2 OR ${heldAt(permission, item)} OR ${heldAt('content.discover', item)})`
/** Lecture `l` of course `courses` opens for them. */
export const lectureViewed = `(courses.views OR ${heldAt('learning.view', 'l.id')})`
/** The columns of a `Course`, of a row of `courses` and its collection `c`. */
export const courseFields = `courses.id, c.title, c.summary, (SELECT json_object('id', subject.id, 'name', subject.name) FROM ${subjects} subject WHERE subject.id = c.subject_id) AS subject,
  courses.opens, CASE WHEN courses.opens < 2 THEN c.paid_note END AS note, courses.home,
  (SELECT COUNT(*) ${lectures('courses.id')} AND ${found('l.id', 'learning.view')}) AS lectures, (SELECT COUNT(*) ${sets('courses.id')} AND ${found('d.id', 'practice.view')}) AS sets,
  (SELECT COUNT(*) ${exams('courses.id')} AND ${found('e.id', 'practice.view')}) AS exams,
  (SELECT COUNT(*) FROM lecture_progress lp JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = lp.lecture_id AND l.published_revision = lp.revision JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
    WHERE lp.organization_id = ?1 AND lp.member_id = ${me} AND lp.completed AND g.collection_id = courses.id AND g.owner_id IS NULL) AS completed,
  CASE WHEN courses.opens > 0 THEN (SELECT l.id ${lectures('courses.id')} AND ${lectureViewed} ORDER BY json_extract(g.publication, '$.title') COLLATE NOCASE, g.id,
    json_extract(shelf.publication, '$.position'), shelf.id, json_extract(l.publication, '$.position'), l.id LIMIT 1) END AS cover`
export const courseFrom = 'FROM courses JOIN collections c ON c.organization_id = ?1 AND c.id = courses.id'
export type CourseRow = Omit<Course, 'subject' | 'opens' | 'counts' | 'home'> & { subject: string | null; opens: 0 | 1 | 2; home: number } & Course['counts']
export const courseOf = ({ subject, opens, home, lectures, sets, exams, ...row }: CourseRow): Course =>
  ({ ...row, subject: subject === null ? null : JSON.parse(subject), opens: (['none', 'part', 'whole'] as const)[opens], home: home === 1, counts: { lectures, sets, exams } })

/** The learning `g` in its collection `c` (row aliases) as a `LearningPlace`, as JSON. */
export const learningPlace = (g: string, c: string) => `json_object('id', ${g}.id, 'title', json_extract(${g}.publication, '$.title'), 'course', json_object('id', ${c}.id, 'title', ${c}.title), 'alone', json(iif(${isAlone(g)}, 'true', 'false')))`
/** Learning `g` (a row alias) is the only path of its course. */
export const isAlone = (g: string) => `(${g}.owner_id IS NULL AND NOT EXISTS (SELECT 1 FROM learnings beside WHERE beside.organization_id = ?1 AND beside.collection_id = ${g}.collection_id
  AND beside.id <> ${g}.id AND beside.owner_id IS NULL AND beside.published_revision IS NOT NULL))`
export const placeOf = (json: string) => JSON.parse(json) as LearningPlace
