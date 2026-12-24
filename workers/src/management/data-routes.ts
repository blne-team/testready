import { Hono } from 'hono'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App } from '../platform/http'
import { idParam, keysetCursor, notFound } from '../platform/request'
import { tutorReports } from '../tools/tutor-conversations'
import { LectureFeedbackStore } from '../learning/feedback'

/**
 * The tutor replies learners reported, and learners' feedback on lectures. Owner-only.
 */
export const dataRoutes = new Hono<App>()
const route = hostedRoute(dataRoutes)

route('GET', '/data/tutor-reports', 'owner', async c => c.json(await tutorReports.list(c, keysetCursor(c.req.query('cursor')))))

route('GET', '/data/tutor-reports/:id', 'owner', async c => {
  const report = await tutorReports.review(c, idParam(c, 'id'))
  if (report) return c.json(report)
  return (await reauthorize(c, 'owner')).response ?? notFound(c)
})

route('GET', '/data/lecture-feedback', 'owner', async c =>
  c.json(await new LectureFeedbackStore(c).list(keysetCursor(c.req.query('cursor')))))
