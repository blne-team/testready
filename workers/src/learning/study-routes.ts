import { Hono } from 'hono'
import { z } from 'zod'
import {
  answerBodyBytes, courseLimits, dayMs, homeLimits, itemResponse, lectureFeedbackKinds, lectureFeedbackLimits, lessonId, requestBodyLimits, type CourseList, type LearnerHome, type LearnerLessonPages, type LecturePictures, type LectureRead, type LessonAnswer,
} from '@testready/shared'
import { memberOf } from '../access/access'
import { organizationRoute } from '../access/routes'
import { courseFilter } from '../catalog/courses'
import { judgeRefusalStatus, writtenAnswerJudge } from '../catalog/grading'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { idField, idParam as param, idsField, keysetCursor, notFound, numberParam, parsed, parseValue, positionCursor, revisionField, sortCursor, trimmedField } from '../platform/request'
import { Courses } from './courses'
import { Study } from './study'

/**
 * Learnings as the people who study them open them. Each statement decides what opens. An agent may read them for its
 * person, but not see how they did, answer for them or move their place.
 */
export const studyRoutes = new Hono<App>()
const at = organizationRoute(studyRoutes)
const route = (method: Parameters<typeof at>[0], path: string, ...handlers: Parameters<typeof at>[4][]) => at(method, path, 'guarded', 'organization', ...handlers)
const own = (method: Parameters<typeof at>[0], path: string, ...handlers: Parameters<typeof at>[4][]) => at(method, path, 'member', 'organization', ...handlers)
const size = requestBodyLimit(requestBodyLimits.learning)
const study = (c: RequestContext) => new Study(c)
/** A learner reaches a lecture only through its learning, so a lecture of another learning is not found. */
const lecture = '/learnings/:id/lectures/:lecture'
const lectureOf = (c: RequestContext) => [param(c, 'id'), param(c, 'lecture')] as const

/** `PUT …/progress`: how many steps of the lesson are on the learner's board, at the published revision they read. */
const placeBody = z.strictObject({ revision: revisionField, step: z.number().int().min(0) })
/** `POST …/answers`: an answer to a question stop of the lesson at the published revision the learner read. */
const answerBody = z.strictObject({ revision: revisionField, questionId: lessonId, response: itemResponse })
/** `POST …/feedback`: what the learner says about the lecture and where in its lesson they were, with the id the browser gives the draft. */
const feedbackBody = z.strictObject({
  id: idField, kind: z.enum(lectureFeedbackKinds), message: trimmedField(lectureFeedbackLimits.messageChars), revision: revisionField, page: z.int().min(1), step: z.int().min(0),
})

/** `today` is when the learner's day began where they are, in epoch milliseconds, which their week is counted from. */
own('GET', '/home', async c => c.json(await study(c).home(numberParam(c.req.query('today'), homeLimits.days * dayMs)) satisfies LearnerHome))
/** The courses the person can reach, and whether each is on their Home, which is theirs to choose. */
const courses = (c: RequestContext) => new Courses(c.get('scope'))
own('GET', '/courses', async c => c.json(await courses(c).list(sortCursor(c.req.query('cursor'), 4), await courseFilter(c)) satisfies CourseList))
own('PUT', '/courses/:id/home', async c => {
  const { shown } = await parsed(c, z.strictObject({ shown: z.boolean() }))
  const course = await courses(c).setHome(param(c, 'id'), shown)
  return course ? c.json({ course }) : notFound(c)
})
/** What is in the courses: learnings, and lectures by their titles. Practice sets and exams are practice's (`practice/routes.ts`). */
route('GET', '/learnings', async c => c.json(await study(c).learnings(sortCursor(c.req.query('cursor'), 5), await courseFilter(c))))
own('GET', '/lectures', async c => c.json(await courses(c).lectures(sortCursor(c.req.query('cursor'), 8), await courseFilter(c))))
/** The collections the member can make a learning of their own from. */
route('GET', '/learning-places', async c => c.json(await study(c).places(sortCursor(c.req.query('cursor'), 2))))
route('GET', '/learnings/:id', async c => {
  const learning = await study(c).overview(param(c, 'id'))
  return learning ? c.json({ learning }) : notFound(c)
})
/** The boards of the lectures `of` names, separated by commas, with what the member has on them. */
own('GET', '/lecture-pictures', async c =>
  c.json(await study(c).pictures(parseValue(idsField(courseLimits.page), c.req.query('of')?.split(','))) satisfies LecturePictures))
route('GET', lecture, async c => {
  const read = await study(c).lecture(...lectureOf(c))
  return read ? c.json(read satisfies LectureRead) : notFound(c)
})
/** The page of the lesson's pages of the published revision after the page position `cursor` names, naming the revision. */
route('GET', `${lecture}/lesson`, async c => {
  const pages = await study(c).lessonPages(...lectureOf(c), positionCursor(c.req.query('cursor')) ?? badRequest())
  return pages ? c.json(pages satisfies LearnerLessonPages) : notFound(c)
})
own('PUT', `${lecture}/progress`, size, async c => {
  const { revision, step } = await parsed(c, placeBody)
  const saved = await study(c).savePlace(...lectureOf(c), revision, step)
  if (saved === 'saved') return c.body(null, 204)
  if (saved === 'invalid') return badRequest()
  return saved === 'changed' ? fail(c, 'lecture_changed', 409) : notFound(c)
})
/** Grades an answer to a question stop and records it; answers what the lesson says to it. A written answer is judged by the learner's model. */
own('POST', `${lecture}/answers`, requestBodyLimit(answerBodyBytes), async c => {
  const { revision, questionId, response } = await parsed(c, answerBody)
  const answer = await study(c).answer(...lectureOf(c), revision, questionId, response, writtenAnswerJudge(c.env, await memberOf(c.get('scope')) ?? ''))
  if (answer !== null && typeof answer === 'object') return c.json({ answer } satisfies { answer: LessonAnswer })
  if (answer === 'invalid') return badRequest()
  if (answer === 'changed') return fail(c, 'lecture_changed', 409)
  if (answer === 'limit') return fail(c, 'answer_limit', 409)
  return answer === null ? notFound(c) : fail(c, answer, judgeRefusalStatus[answer])
})
own('POST', `${lecture}/feedback`, size, async c => {
  const { id, ...feedback } = await parsed(c, feedbackBody)
  const sent = await study(c).sendFeedback(...lectureOf(c), id, feedback)
  if (sent === 'sent') return c.body(null, 204)
  if (sent === 'invalid') return badRequest()
  if (sent === 'changed') return fail(c, 'lecture_changed', 409)
  return sent === 'limit' ? fail(c, 'feedback_limit', 429) : notFound(c)
})
at('GET', '/lecture-feedback', 'reports.read', 'organization', async c => c.json(await study(c).feedback(keysetCursor(c.req.query('cursor')))))
