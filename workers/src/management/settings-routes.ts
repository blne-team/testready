import { Hono } from 'hono'
import { groupQuotasInput, languagesInput, limitsInput, memberQuotasInput, registrationInput, retentionInput } from '@testready/shared'
import { organizationRoute, unchanged } from '../access/routes'
import { fail, type App, type RequestContext } from '../platform/http'
import { idParam, parsed } from '../platform/request'
import { sectionPermission, SettingsRepository } from './settings'

/** An organization's settings, a section at a time, and the quotas of its members and groups. */
export const settingsRoutes = new Hono<App>()
const route = organizationRoute(settingsRoutes)
const store = (c: RequestContext) => new SettingsRepository(c.get('scope'))

route('GET', '/settings', 'member', 'organization', async c => {
  const settings = await store(c).read()
  return settings ? c.json(settings) : fail(c, 'not_allowed', 403)
})

const inputs = { languages: languagesInput, registration: registrationInput, limits: limitsInput, retention: retentionInput }
for (const section of Object.keys(inputs) as (keyof typeof inputs)[]) {
  route('PUT', `/settings/${section}`, sectionPermission(section), 'organization', async c => {
    const { revision, ...value } = await parsed(c, inputs[section])
    return await store(c).save(section, value as never, revision) ? c.json(await store(c).read()) : unchanged(c)
  })
}

const quotasSaved = async (c: RequestContext, saved: boolean) => saved ? c.body(null, 204) : unchanged(c)
route('PUT', '/quotas/members/:id', 'limits.write', 'organization', async c => {
  const { quotas, expected } = await parsed(c, memberQuotasInput)
  return quotasSaved(c, await store(c).setQuotas('member', idParam(c, 'id'), quotas, expected))
})
route('PUT', '/quotas/groups/:id', 'limits.write', 'organization', async c => {
  const { quotas, expected } = await parsed(c, groupQuotasInput)
  return quotasSaved(c, await store(c).setQuotas('group', idParam(c, 'id'), quotas, expected))
})
