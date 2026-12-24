import { Hono } from 'hono'
import { hostedRoute } from '../platform/authorization'
import type { App } from '../platform/http'
import type { CatalogSetPage } from '@testready/shared'
import { idField, parseValue } from '../platform/request'
import { CatalogRepository, setCursor } from './repository'

/** The practice sets on offer to learners. */
export const catalogRoutes = new Hono<App>()
const route = hostedRoute(catalogRoutes)

/** A page of the practice sets on offer after the `cursor` query value, or with `set` (a slug) only that set. */
route('GET', '/sets', 'practice.read', async c => {
  const set = c.req.query('set')
  return c.json(await new CatalogRepository(c).list(setCursor(c.req.query('cursor')), set === undefined ? null : parseValue(idField, set)) satisfies CatalogSetPage)
})
