import { Hono } from 'hono'
import { hostedRoute } from '../platform/authorization'
import type { App } from '../platform/http'
import type { CatalogSetPage } from '@testready/shared'
import { idField, idParam, notFound, numberParam, parseValue } from '../platform/request'
import { CatalogRepository, setCursor } from './repository'
import { Materials } from './materials'
import { QuestionImages } from './question-images'

/**
 * The catalog for learners, and its stored files. Each file has one route for everyone who may see it: SQL serves staff
 * what drafts show and readers what is published.
 */
export const catalogRoutes = new Hono<App>()
const route = hostedRoute(catalogRoutes)

/** A page of the practice sets on offer after the `cursor` query value, or with `set` (a slug) only that set. */
route('GET', '/sets', 'practice.read', async c => {
  const set = c.req.query('set')
  return c.json(await new CatalogRepository(c).list(setCursor(c.req.query('cursor')), set === undefined ? null : parseValue(idField, set)) satisfies CatalogSetPage)
})
route('GET', '/images/:image', 'session', c => new QuestionImages(c).serve(idParam(c, 'image')))
/**
 * A material at a revision, and its original, for whoever may read that revision: its staff, its readers, or its owner.
 * Its sections come a page at a time, from `?from=` (`MaterialRead`); agents read them too (the MCP `read_material`).
 */
route('GET', '/materials/:id/revisions/:revision', 'session', { agent: 'learning:read' }, async c => {
  const from = c.req.query('from')
  const read = await new Materials(c).read(idParam(c, 'id'), numberParam(c.req.param('revision'), 0), from === undefined ? 0 : numberParam(from, 0))
  return read ? c.json(read) : notFound(c)
})
route('GET', '/materials/:id/revisions/:revision/file', 'session', c =>
  new Materials(c).serveFile(idParam(c, 'id'), numberParam(c.req.param('revision'), 0)))
