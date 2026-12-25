import type { Problem } from '@testready/shared'
import { authorize } from '../../access/access'
import { unchanged } from '../../access/routes'
import { fail, type RequestContext } from '../../platform/web/http'
import { notFound } from '../../platform/web/request'

/**
 * The answer to `PUT …/publication` of record `id`, under `key`: the record once published (`published`), also when its draft
 * at `revision` is what learners see already. Else why not: it moved on (with it as it is now), or it is not ready, with
 * every problem to fix.
 */
export async function publicationAnswer<T extends { revision: number; publishedRevision: number | null }>(c: RequestContext, id: string, key: string, revision: number,
  published: T | null, read: () => Promise<T | null>, problems: (record: T) => Promise<Problem[]>) {
  if (published) return c.json({ [key]: published })
  if (!(await authorize(c.get('scope'), 'content.publish', id)).allowed) return unchanged(c)
  const current = await read()
  if (!current) return notFound(c)
  if (current.revision !== revision) return fail(c, 'management_conflict', 409, { current })
  return current.publishedRevision === revision ? c.json({ [key]: current }) : fail(c, 'not_ready', 409, { problems: await problems(current) })
}
