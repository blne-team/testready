import { Hono } from 'hono'
import { z } from 'zod'
import { aiTraceRetentionLimits } from '@testready/shared'
import { hostedRoute, reauthorize, unchanged } from '../platform/authorization'
import type { App } from '../platform/http'
import { editorOf } from '../platform/site-settings'
import { idParam, keysetCursor, notFound, parsed, revisionField } from '../platform/request'
import { readTraceRetention, updateTraceRetention } from '../platform/trace-retention'
import { tutorReports } from '../tools/tutor-conversations'
import { LectureFeedbackStore } from '../learning/feedback'

/**
 * Site data policy: how long tutor run records (traces and saved run content, never conversations) are kept, the tutor
 * replies learners reported, and learners' feedback on lectures. Owner-only.
 */
export const dataRoutes = new Hono<App>()
const route = hostedRoute(dataRoutes)

/** The retention in days, within `aiTraceRetentionLimits`, at the revision the owner read. */
const retentionBody = z.strictObject({
  days: z.int().min(aiTraceRetentionLimits.minDays).max(aiTraceRetentionLimits.maxDays),
  revision: revisionField,
})

route('GET', '/data/retention', 'owner', async c => c.json(await readTraceRetention(c.env.DB)))

route('PUT', '/data/retention', 'owner', async c => {
  const retention = await parsed(c, retentionBody)
  const saved = await updateTraceRetention(c.env.DB, await editorOf(c), retention)
  if (!saved) return unchanged(c)
  return c.json(await readTraceRetention(c.env.DB))
})

route('GET', '/data/tutor-reports', 'owner', async c => c.json(await tutorReports.list(c, keysetCursor(c.req.query('cursor')))))

route('GET', '/data/tutor-reports/:id', 'owner', async c => {
  const report = await tutorReports.review(c, idParam(c, 'id'))
  if (report) return c.json(report)
  return (await reauthorize(c, 'owner')).response ?? notFound(c)
})

route('GET', '/data/lecture-feedback', 'owner', async c =>
  c.json(await new LectureFeedbackStore(c).list(keysetCursor(c.req.query('cursor')))))
