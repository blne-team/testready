import equal from 'fast-deep-equal'
import { Hono } from 'hono'
import { groupQuotasInput, memberQuotasInput, settingsInputs, settingsPermissions, type SettingsSection } from '@testready/shared'
import { organizationRoute, unchanged } from '../../access/routes'
import { fail, type App, type RequestContext } from '../../platform/web/http'
import { idParam, parsed } from '../../platform/web/request'
import { SettingsRepository } from './settings'

/** An organization's settings, a section at a time, and the quotas of its members and groups. */
export const settingsRoutes = new Hono<App>()
const route = organizationRoute(settingsRoutes)
const store = (c: RequestContext) => new SettingsRepository(c.get('scope'))

route('GET', '/settings', 'guarded', 'organization', async c => {
  const settings = await store(c).read()
  return settings ? c.json(settings) : fail(c, 'not_allowed', 403)
})

for (const section of Object.keys(settingsInputs) as SettingsSection[]) {
  route('PUT', `/settings/${section}`, settingsPermissions[section], 'organization', async c => {
    const { value, expected } = await parsed(c, settingsInputs[section])
    if (await store(c).save(section, value, expected)) return c.json(await store(c).read())
    const now = (await store(c).read())?.[section] ?? null
    // As the page read it, the section names a group people who register may not join.
    return equal(now, expected) ? fail(c, 'source_unavailable', 409) : unchanged(c, undefined, now)
  })
}

const quotasSaved = async (c: RequestContext, of: 'member' | 'group', id: string, saved: boolean) =>
  saved ? c.body(null, 204) : unchanged(c, () => store(c).hasHolder(of, id), of === 'member' ? (await store(c).storage(id))?.own ?? null : (await store(c).groupQuotas(id))?.quotas ?? null)
route('PUT', '/quotas/members/:id', 'limits.write', 'organization', async c => {
  const [id, { quotas, expected }] = [idParam(c, 'id'), await parsed(c, memberQuotasInput)]
  return quotasSaved(c, 'member', id, await store(c).setQuotas('member', id, quotas, expected))
})
route('PUT', '/quotas/groups/:id', 'limits.write', 'organization', async c => {
  const [id, { quotas, expected }] = [idParam(c, 'id'), await parsed(c, groupQuotasInput)]
  return quotasSaved(c, 'group', id, await store(c).setQuotas('group', id, quotas, expected))
})
