import { courseLimits, noSubject, type Course, type LearningPlace } from '@testready/shared'
import { collectionOpen } from '../access/sql/conditions'
import { me, withMe } from '../access/repository'
import { freeInside, givenTo, heldAt, holdings, placesOf } from '../access/sql/rule'
import { badRequest, type RequestContext } from '../platform/web/http'
import { agentSession } from '../platform/web/identity'
import { idField, parseValue, trimmedField } from '../platform/web/request'
import { newestRelease } from './questions/releases'

/**
 * A course as one person finds it, in SQL (design/platform/courses.md): how much of it opens for them, whether it is on
 * their Home, and what they would find in it. A course is a collection. Everything that lists courses, or what is in them,
 * reads this and nothing else. ?1 is the organization and ?2 the session, and a statement begins with `withMe`.
 */

/** The organization's subjects as rows of (id, name, position), for a FROM. */
export const subjects = `(SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.name') AS name, key AS position
  FROM organization_settings settings, json_each(settings.subjects) WHERE settings.organization_id = ?1)`

const studying = ['learning.view', 'practice.view'] as const
/** Something published in course `course` (a SQL expression) opens for them. */
const partOpens = (course: string) => `(EXISTS (SELECT 1 ${lectures(course)} AND ${heldAt('learning.view', 'l.id')})
  OR EXISTS (SELECT 1 ${sets(course)} AND ${heldAt('practice.view', 'd.id')}) OR EXISTS (SELECT 1 ${exams(course)} AND ${heldAt('practice.view', 'e.id')})
  OR EXISTS (SELECT 1 ${materials(course)} AND ${heldAt('learning.view', 'm.id')}))`

/**
 * What is published in course `course` (a SQL expression), for a FROM: the lectures `l` of its learnings `g`, its practice sets `d` with their newest release `r`,
 * its exams `e` and its study materials `m`. Each begins at the course: SQLite, which keeps no statistics here, would read the whole organization's, so the
 * indexes are named and CROSS JOIN keeps the order.
 */
export const lectures = (course: string) => `FROM learnings g INDEXED BY learnings_collection CROSS JOIN learning_lectures l INDEXED BY learning_lectures_learning ON l.organization_id = ?1 AND l.learning_id = g.id AND l.published_revision IS NOT NULL
  CROSS JOIN learning_modules shelf ON shelf.organization_id = ?1 AND shelf.id = l.published_module_id AND shelf.published_revision IS NOT NULL
  WHERE g.organization_id = ?1 AND g.collection_id = ${course} AND g.owner_id IS NULL AND g.published_revision IS NOT NULL`
const sets = (course: string) => `FROM practice_sets d INDEXED BY practice_sets_collection CROSS JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND r.exam_only = 0 AND ${newestRelease('r')} WHERE d.organization_id = ?1 AND d.collection_id = ${course}`
const exams = (course: string) => `FROM collection_exams e INDEXED BY collection_exams_collection WHERE e.organization_id = ?1 AND e.collection_id = ${course} AND e.published_revision IS NOT NULL`
const materials = (course: string) => `FROM materials m INDEXED BY materials_collection WHERE m.organization_id = ?1 AND m.collection_id = ${course} AND m.published_revision IS NOT NULL`

/** Item `item` of a course (a row alias of `resources`) is published, so that a learner may meet it; so is a course that is open. */
export const publishedItem = (item: string) => {
  const table = (name: string) => `EXISTS (SELECT 1 FROM ${name} part WHERE part.organization_id = ?1 AND part.id = ${item}.id AND part.published_revision IS NOT NULL)`
  return `CASE ${item}.kind WHEN 'collection' THEN ${collectionOpen(`${item}.id`)} WHEN 'learning' THEN ${table('learnings')} WHEN 'module' THEN ${table('learning_modules')} WHEN 'lecture' THEN ${table('learning_lectures')}
  WHEN 'set' THEN EXISTS (SELECT 1 FROM catalog_releases r WHERE r.organization_id = ?1 AND r.practice_set_id = ${item}.id AND r.exam_only = 0 AND ${newestRelease('r')}) WHEN 'exam' THEN ${table('collection_exams')} WHEN 'material' THEN ${table('materials')} ELSE 0 END`
}
const heldScopes = (which: string) => `SELECT scope_id FROM holdings WHERE permission ${which}`

/**
 * The tables of a statement about courses, after `withMe`: `courses` has a row for each open course the person may know of.
 * Its `opens` is 2 for a course that opens as a whole, 1 in part and 0 not at all; `views` whether all its lectures open;
 * `known` whether they may know of all that is in it; `home` whether it is on their Home, `studied` when they were last in it,
 * and `given` whether it was given to them in particular, through group `through`.
 *
 * What someone holds is a few rows, read once (`holdings`). They lead to the courses with a part that may open (`inside`), as
 * the items with an opening of their own do, which also say what stays closed to them (`shut`): the many lectures of an
 * organization are never each asked about. Nor is a course that nothing they hold could open: `near` finds whether a role at it
 * or in it does, something free in it, or a role across the organization (`across`) that opens more than what is free. What they
 * did is found from their own progress and, in each course, their newest attempt, so none of it is a record to keep. A course is
 * on their Home if they chose so, and else if it was given to them.
 */
export const courseTables = `holdings AS MATERIALIZED (${holdings([...studying, 'content.discover'])}),
  inside AS MATERIALIZED (${placesOf(heldScopes("IN ('learning.view', 'practice.view')"))}),
  heard AS MATERIALIZED (${placesOf(heldScopes("= 'content.discover'"))}),
  across AS MATERIALIZED (SELECT COUNT(*) > 0 AS held, IFNULL(MAX(permission <> 'content.discover' AND state IN (0, 2)), 0) AS wide, IFNULL(MAX(permission = 'content.discover'), 0) AS known FROM holdings WHERE scope_id = ?1),
  near AS MATERIALIZED (SELECT c.id, c.id IN (SELECT scope_id FROM inside) OR ${freeInside('c.id')} AS inside, across.wide, across.known OR c.id IN (${heldScopes("= 'content.discover'")}) AS known
    FROM across CROSS JOIN collections c WHERE c.organization_id = ?1 AND c.published_at IS NOT NULL AND c.archived_at IS NULL
      AND (across.held OR c.id IN (SELECT scope_id FROM inside) OR c.id IN (SELECT scope_id FROM heard))),
  asked AS MATERIALIZED (SELECT c.id, (c.inside OR c.wide) AND ${heldAt('learning.view', 'c.id')} AS views, (c.inside OR c.wide) AND ${heldAt('practice.view', 'c.id')} AS practises, c.inside, c.known,
      (c.inside OR c.wide) AND EXISTS (SELECT 1 FROM resource_scopes shut INDEXED BY resource_scopes_opening CROSS JOIN resources own ON own.organization_id = ?1 AND own.id = shut.resource_id
        WHERE shut.organization_id = ?1 AND shut.scope_id = c.id AND shut.opening = 'given' AND own.id <> c.id AND ${publishedItem('own')}
          AND NOT CASE WHEN own.kind IN ('set', 'exam') THEN ${heldAt('practice.view', 'own.id')} ELSE ${heldAt('learning.view', 'own.id')} END) AS shut
    FROM near c),
  reached AS MATERIALIZED (SELECT id, views AND NOT shut AS views, known,
      CASE WHEN (views OR practises) AND NOT shut THEN 2 WHEN (views OR practises OR inside) AND ${partOpens('asked.id')} THEN 1
      WHEN known OR id IN (SELECT scope_id FROM heard) THEN 0 END AS opens FROM asked),
  given AS MATERIALIZED (SELECT place.scope_id AS id, CASE WHEN COUNT(*) = COUNT(held.group_id) THEN MIN(held.group_id) END AS through
    FROM (${givenTo(me, studying)}) held CROSS JOIN resource_scopes place ON place.organization_id = ?1 AND place.resource_id = held.scope_id WHERE place.scope_id IN (SELECT id FROM reached) GROUP BY place.scope_id),
  studied AS MATERIALIZED (SELECT id, MAX(at) AS at FROM (
      SELECT g.collection_id AS id, lp.updated_at AS at FROM lecture_progress lp JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = lp.lecture_id JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
        WHERE lp.organization_id = ?1 AND lp.member_id = ${me}
      UNION ALL SELECT reached.id, (SELECT MAX(a.updated_at) FROM attempts a WHERE a.organization_id = ?1 AND a.member_id = ${me} AND a.collection_id = reached.id) FROM reached)
    WHERE at IS NOT NULL GROUP BY id),
  courses AS MATERIALIZED (SELECT reached.id, reached.opens, reached.views, reached.known, given.id IS NOT NULL AS given, given.through, studied.at AS studied, chosen.chosen_at,
      reached.opens > 0 AND IFNULL(chosen.shown, given.id IS NOT NULL) AS home
    FROM reached LEFT JOIN given ON given.id = reached.id LEFT JOIN studied ON studied.id = reached.id
      LEFT JOIN home_courses chosen ON chosen.organization_id = ?1 AND chosen.member_id = ${me} AND chosen.collection_id = reached.id
    WHERE reached.opens IS NOT NULL)`

/** What a list of courses, or of what is in them, keeps to: these courses, one subject, and words in the title. */
export interface Within { courses?: readonly string[]; subject?: string; q?: string }

/** The filter a request names (`CourseFilter`): `course`, `subject`, `home` (1) and `q`, each left out for none. Which courses are on the person's Home is asked here, once, and is not for their agents. */
export async function courseFilter(c: RequestContext): Promise<Within> {
  const { course, subject, home, q } = c.req.query()
  const { db, organization, session } = c.get('scope')
  if (home === '1' && agentSession(c)) badRequest()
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

/** In a course that opens as a whole, or that they may know all of, everything is there to find; in another, `item` is asked about. */
export const found = (item: string, permission: 'learning.view' | 'practice.view') => `(courses.opens = 2 OR courses.known OR ${heldAt(permission, item)} OR ${heldAt('content.discover', item)})`
/** Lecture `l` of course `courses` opens for them. */
export const lectureViewed = `(courses.views OR ${heldAt('learning.view', 'l.id')})`
/** The columns of a `Course`, of a row of `courses` and its collection `c`. */
export const courseFields = `courses.id, c.title, c.summary, (SELECT json_object('id', subject.id, 'name', subject.name) FROM ${subjects} subject WHERE subject.id = c.subject_id) AS subject,
  courses.opens, CASE WHEN courses.opens < 2 THEN c.access_note END AS note, courses.home,
  (SELECT COUNT(*) ${lectures('courses.id')} AND ${found('l.id', 'learning.view')}) AS lectures, (SELECT COUNT(*) ${sets('courses.id')} AND ${found('d.id', 'practice.view')}) AS sets,
  (SELECT COUNT(*) ${exams('courses.id')} AND ${found('e.id', 'practice.view')}) AS exams, (SELECT COUNT(*) ${materials('courses.id')} AND ${found('m.id', 'learning.view')}) AS materials,
  (SELECT COUNT(*) FROM lecture_progress lp JOIN learning_lectures l ON l.organization_id = ?1 AND l.id = lp.lecture_id AND l.published_revision = lp.revision JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
    WHERE lp.organization_id = ?1 AND lp.member_id = ${me} AND lp.completed AND g.collection_id = courses.id AND g.owner_id IS NULL) AS completed,
  CASE WHEN courses.opens > 0 THEN (SELECT l.id ${lectures('courses.id')} AND ${lectureViewed} ORDER BY json_extract(g.publication, '$.title') COLLATE NOCASE, g.id,
    json_extract(shelf.publication, '$.position'), shelf.id, json_extract(l.publication, '$.position'), l.id LIMIT 1) END AS cover`
export const courseFrom = 'FROM courses JOIN collections c ON c.organization_id = ?1 AND c.id = courses.id'
export type CourseRow = Omit<Course, 'subject' | 'opens' | 'counts' | 'home'> & { subject: string | null; opens: 0 | 1 | 2; home: number } & Course['counts']
export const courseOf = ({ subject, opens, home, lectures, sets, exams, materials, ...row }: CourseRow): Course =>
  ({ ...row, subject: subject === null ? null : JSON.parse(subject), opens: (['none', 'part', 'whole'] as const)[opens], home: home === 1, counts: { lectures, sets, exams, materials } })

/** The learning `g` in its collection `c` (row aliases) as a `LearningPlace`, as JSON. */
export const learningPlace = (g: string, c: string) => `json_object('id', ${g}.id, 'title', json_extract(${g}.publication, '$.title'), 'course', json_object('id', ${c}.id, 'title', ${c}.title), 'alone', json(iif(${isAlone(g)}, 'true', 'false')))`
/** Learning `g` (a row alias) is the only path of its course. */
export const isAlone = (g: string) => `(${g}.owner_id IS NULL AND NOT EXISTS (SELECT 1 FROM learnings beside WHERE beside.organization_id = ?1 AND beside.collection_id = ${g}.collection_id
  AND beside.id <> ${g}.id AND beside.owner_id IS NULL AND beside.published_revision IS NOT NULL))`
export const placeOf = (json: string) => JSON.parse(json) as LearningPlace
