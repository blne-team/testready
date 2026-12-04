import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { aiTraceRetentionLimits } from '../../../packages/shared/src/hosted-ai'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, fields, integer, payload, type App } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { readTraceRetention, updateTraceRetention } from '../tutor/retention'

/** Site data policy: how long tutor run records and saved conversations are kept. Owner-only. */
export const dataRoutes = new Hono<App>()
const route = hostedRoute(dataRoutes)

route('GET', '/data/retention', 'owner', async c => c.json(await readTraceRetention(c.env.DB)))

route('PUT', '/data/retention', 'owner', async c => {
  const body = fields(await payload(c))
  const days = integer(body.days, aiTraceRetentionLimits.minDays)
  if (days > aiTraceRetentionLimits.maxDays) return badRequest()
  const saved = await updateTraceRetention(c.env.DB, { days, revision: integer(body.revision, 0) }, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readTraceRetention(c.env.DB))
})
