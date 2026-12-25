import { fail, type RequestContext } from '../../platform/web/http'
import { notFound } from '../../platform/web/request'
import { LearningAuthoring } from './authoring'
import type { Published } from './store'

/**
 * The answer to a change of item `id` of `kind` that changed nothing: it is out of the author's reach, only theirs to read,
 * or there and conflicting with what it is now.
 */
export async function stillThere(c: RequestContext, kind: Published, id: string, details: object = {}) {
  const reach = await new LearningAuthoring(c).reach(kind, id)
  if (!reach) return notFound(c)
  return reach === 'read' ? fail(c, 'not_allowed', 403) : fail(c, 'management_conflict', 409, details)
}

/**
 * The answer to a save of item `id` at `revision` (null for a new one) that saved nothing, as `unsaved` answers for other
 * records: the item as it is now when it moved on (`current`), or else that the save names something that is not there.
 */
export async function unsavedDraft(c: RequestContext, kind: Published, id: string, revision: number | null, current: () => Promise<{ revision: number } | null>) {
  const now = await current()
  if (await new LearningAuthoring(c).reach(kind, id) === 'edit' && (now?.revision ?? null) === revision) return fail(c, 'source_unavailable', 409)
  return stillThere(c, kind, id, { current: now })
}
