import { Hono } from 'hono'
import { materialBatchBodyBytes, materialSectionBatch, ownMaterialInput } from '@testready/shared'
import { organizationRoute } from '../../access/routes'
import { materialFileRoutes } from '../../catalog/materials/material-files'
import { Materials } from '../../catalog/materials/materials'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idParam, notFound, parsed } from '../../platform/web/request'
import { fileUse } from '../storage/stored-file-uses'
import { textUse } from '../storage/text-use'

/** A member's own materials in a learning, private to them. Each statement decides: their own space, and a learning open to them. */
export const ownMaterialRoutes = new Hono<App>()
const route = organizationRoute(ownMaterialRoutes)
const materials = (c: RequestContext) => new Materials(c.get('scope'))
const material = '/learnings/:id/materials/:material'

/** Their originals, stored before the material that names them is added. */
materialFileRoutes(route, '/learnings/:id/material-files', 'guarded', 'organization', learningId => ({ learningId, files: fileUse }))

/**
 * Begins adding a material to the learning with its title and original (`MaterialSave`); its sections follow in batches,
 * and the last adds it. A material added already never changes (`material_save_changed`).
 */
route('PUT', material, 'guarded', 'organization', async c => {
  const [learning, id, { title, file }] = [idParam(c, 'id'), idParam(c, 'material'), await parsed(c, ownMaterialInput)]
  const save = await materials(c).beginOwn(learning, id, title, file)
  if (save) return c.json(save)
  return await materials(c).addedOwn(learning, id) ? fail(c, 'material_save_changed', 409) : notFound(c)
})

/**
 * A batch of a material being added (`MaterialSectionBatch`): the sections written, and with the last the material as
 * listed. A batch whose text would take the member past their text quota is `text_storage_limit`.
 */
route('PUT', `${material}/sections`, 'guarded', 'organization', requestBodyLimit(materialBatchBodyBytes, 'material_batch_too_large'), async c => {
  const result = await materials(c).writeOwnSections(idParam(c, 'id'), idParam(c, 'material'), await parsed(c, materialSectionBatch), textUse)
  if (!result) return notFound(c)
  if (result === 'changed') return fail(c, 'material_save_changed', 409)
  if (result === 'duplicate') return badRequest()
  return 'text' in result ? fail(c, 'text_storage_limit', 409, result.text) : c.json(result)
})

route('DELETE', material, 'guarded', 'organization', async c =>
  await materials(c).removeOwn(idParam(c, 'id'), idParam(c, 'material')) ? c.body(null, 204) : notFound(c))
