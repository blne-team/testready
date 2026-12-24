import { env } from 'cloudflare:workers'
import { newId } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { app } from '../src/app'
import { api, call } from './helpers/api'
import { organization } from './helpers/organizations'

/** The platform's own tables, which belong to no organization. Every other table names the organization of each row. */
const platformTables = ['accounts', 'passkeys', 'sessions', 'recovery_links', 'sign_in_providers', 'auth_identities', 'login_challenges', 'platform_settings', 'platform_audit',
  'stored_file_sweep', 'role_permissions', 'role_opens']

describe('organizations are kept apart', () => {
  it('in every table, by the organization each row names', async () => {
    const { results } = await env.DB.prepare(`SELECT t.name FROM sqlite_master t WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite_%' AND t.name NOT LIKE '_cf_%' AND t.name NOT LIKE 'd1_%'
      AND t.name NOT LIKE '%_search%' AND t.name <> 'organizations' AND NOT EXISTS (SELECT 1 FROM pragma_table_info(t.name) WHERE name = 'organization_id') ORDER BY t.name`).all<{ name: string }>()
    expect(results.map(row => row.name)).toEqual([...platformTables].sort())
  })

  it('on every route, which answers an owner of another organization as if there were nothing', async () => {
    const [here, there] = [await organization(), await organization()]
    const routes = [...new Set(app.routes.filter(route => route.method !== 'ALL' && route.path.startsWith(`${api}/orgs/:organization`)).map(route => `${route.method} ${route.path}`))]
    expect(routes.length).toBeGreaterThan(9)
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string]
      const address = path.replace(':organization', here.id).replace(/:\w+/g, here.owner.id)
      expect((await call(address, { method, cookie: there.owner.cookie, ...(method !== 'GET' && { body: {} }) })).status, route).toBe(404)
      expect((await call(address.replace(here.id, newId()), { method, cookie: there.owner.cookie, ...(method !== 'GET' && { body: {} }) })).status, route).toBe(404)
      expect((await call(address, { method, ...(method !== 'GET' && { body: {} }) })).status, route).toBe(401)
    }
    expect((await here.call(here.owner, '/session')).status).toBe(200)
  })
})
