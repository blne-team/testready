import { Hono } from 'hono'
import { z } from 'zod'
import {
  groupPriority, learnerQuotaRanges, siteLimitRanges, type GroupQuotas, type LearnerQuotas, type SiteLimitValues,
} from '@testready/shared'
import { hostedRoute, unchanged } from '../platform/authorization'
import type { App, RequestContext } from '../platform/http'
import { accountQuotasWrite, groupQuotasJson, groupQuotasWrite, readSiteLimits, updateSiteLimits } from '../platform/quotas'
import { idParam, parsed, revisionField } from '../platform/request'
import { editorOf } from '../platform/site-settings'
import { claimWindowStart } from '../platform/stored-objects'
import { accountQuotasOf, accountQuotasView } from './quotas'

/**
 * The site's protective limits and every account's quotas, owner-only: the site's own limits and the default quotas
 * (Site → Limits), a learner group's quotas, and an account's own (Users). Each save is guarded by what the owner read and
 * audited.
 */
export const quotaRoutes = new Hono<App>()
const route = hostedRoute(quotaRoutes)

const ranged = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max)
const quotasShape = {
  fileBytes: ranged(learnerQuotaRanges.fileBytes), textBytes: ranged(learnerQuotaRanges.textBytes), learnings: ranged(learnerQuotaRanges.learnings),
  boards: ranged(learnerQuotaRanges.boards), answerChars: ranged(learnerQuotaRanges.answerChars),
} satisfies Record<keyof LearnerQuotas, z.ZodType>
const quotasField = z.strictObject(quotasShape)
const groupQuotasField = z.strictObject({ ...quotasShape, priority: ranged(groupPriority) }) satisfies z.ZodType<GroupQuotas>
const limitsField = z.strictObject({
  uploadBytes: ranged(siteLimitRanges.uploadBytes), tutorBoardTokens: ranged(siteLimitRanges.tutorBoardTokens),
  tutorObjectChars: ranged(siteLimitRanges.tutorObjectChars),
}) satisfies z.ZodType<SiteLimitValues>

const bodies = {
  site: z.strictObject({ limits: limitsField, quotas: quotasField, revision: revisionField }),
  account: z.strictObject({ quotas: quotasField.nullable(), expected: quotasField.nullable() }),
  group: z.strictObject({ quotas: groupQuotasField.nullable(), expected: groupQuotasField.nullable() }),
}

/** The answer to a save that changed nothing: the owner lost access, the record is gone, or it changed since they read it. */
const unsaved = (c: RequestContext, exists: string, id: string) =>
  unchanged(c, async () => !!await c.env.DB.prepare(exists).bind(id).first())

route('GET', '/site/limits', 'owner', async c => c.json(await readSiteLimits(c.env.DB)))

route('PUT', '/site/limits', 'owner', async c => {
  const saved = await updateSiteLimits(c.env.DB, await editorOf(c), await parsed(c, bodies.site))
  if (!saved) return unchanged(c)
  return c.json(await readSiteLimits(c.env.DB))
})

route('PUT', '/quotas/accounts/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const { quotas, expected } = await parsed(c, bodies.account)
  const { DB } = c.env
  const [saved, , view] = await DB.batch([
    ...accountQuotasWrite(DB, await editorOf(c), id, quotas, expected),
    DB.prepare(`SELECT ${accountQuotasView('?1', '?2')} AS quotas`).bind(id, claimWindowStart()),
  ])
  if (!saved!.meta.changes) return unsaved(c, 'SELECT 1 FROM users WHERE id = ?', id)
  return c.json(accountQuotasOf((view!.results[0] as { quotas: string }).quotas))
})

route('PUT', '/quotas/groups/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const { quotas, expected } = await parsed(c, bodies.group)
  const { DB } = c.env
  const [saved, , view] = await DB.batch([
    ...groupQuotasWrite(DB, await editorOf(c), id, quotas, expected),
    DB.prepare(`SELECT ${groupQuotasJson('?1')} AS quotas`).bind(id),
  ])
  if (!saved!.meta.changes) return unsaved(c, 'SELECT 1 FROM learner_groups WHERE id = ?', id)
  const row = view!.results[0] as { quotas: string | null }
  return c.json({ quotas: row.quotas === null ? null : JSON.parse(row.quotas) as GroupQuotas })
})
