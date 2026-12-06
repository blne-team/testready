import { Hono } from 'hono'
import { z } from 'zod'
import { aiTraceRetentionLimits } from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { idParam, keysetCursor, notFound, parsed, revisionField } from '../platform/request'
import { readTraceRetention, updateTraceRetention } from '../platform/trace-retention'
import { practiceTutorReports, reviewPracticeTutorReport } from '../practice/tutor-reports'

/** Site data policy: how long tutor run records and saved conversations are kept, and the tutor replies learners reported. Owner-only. */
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
  const saved = await updateTraceRetention(c.env.DB, retention, c.get('actor').id, await sessionDigest(c))
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readTraceRetention(c.env.DB))
})

route('GET', '/data/tutor-reports', 'owner', async c => c.json(await practiceTutorReports(c, keysetCursor(c.req.query('cursor')))))

route('GET', '/data/tutor-reports/:id', 'owner', async c => {
  const report = await reviewPracticeTutorReport(c, idParam(c, 'id'))
  if (report) return c.json(report)
  return (await reauthorize(c, 'owner')).response ?? notFound(c)
})
