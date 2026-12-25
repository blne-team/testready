import { Hono } from 'hono'
import { materialBatchBodyBytes, materialDraftInput, materialSectionBatch, publicationInput, requestBodyLimits } from '@testready/shared'
import { organizationRoute, unchanged, unsaved } from '../../access/routes'
import { materialFileRoutes } from '../../catalog/materials/material-files'
import { QuestionImages } from '../../catalog/questions/question-images'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idParam, notFound, parsed, sortCursor } from '../../platform/web/request'
import { wholeUpload } from '../../platform/storage/stored-objects'
import { MaterialRepository } from './material-repository'
import { publicationAnswer } from './publications'

/** A collection's materials and question images, as its staff write and publish them. */
export const materialRoutes = new Hono<App>()
const route = organizationRoute(materialRoutes)
const store = (c: RequestContext) => new MaterialRepository(c.get('scope'))
const bodySize = requestBodyLimit(requestBodyLimits.management)
const here = { param: 'id' }

route('GET', '/collections/:id/materials', 'content.read', here, async c =>
  c.json(await store(c).materials(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 2))))

route('GET', '/materials/:id', 'content.read', here, async c => {
  const material = await store(c).material(idParam(c, 'id'))
  return material ? c.json({ material }) : notFound(c)
})

/** The originals of a collection's materials, stored before the draft that names them is saved. */
materialFileRoutes(route, '/collections/:id/material-files', 'content.write', here, collectionId => ({ collectionId }))
/** The images of a collection's questions, stored before the draft that shows them is saved. */
route('PUT', '/collections/:id/question-images/:image', 'content.write', here, wholeUpload, c =>
  new QuestionImages(c.get('scope')).upload(c, idParam(c, 'id'), idParam(c, 'image')))

/**
 * Begins saving a collection material's draft with its details (`MaterialSave`); its sections follow in batches. A save of
 * an existing draft's details alone (`keepSections`) keeps its sections and answers the material's summary.
 */
route('PUT', '/materials/:id', 'guarded', 'organization', bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, file, keepSections, ...details } = await parsed(c, materialDraftInput)
  const over = { revision, current: () => store(c).summary(id) }
  if (keepSections) {
    if (revision === null) return badRequest()
    const material = await store(c).saveDetails(id, collectionId, details, file, revision)
    return material ? c.json({ material }) : unsaved(c, 'content.write', id, over)
  }
  const save = await store(c).save(id, collectionId, details, file, revision)
  return save ? c.json(save) : unsaved(c, 'content.write', revision === null ? collectionId : id, over)
})

/**
 * A batch of a material's save in progress (`MaterialSectionBatch`): answers the sections written, and with the last the
 * material's summary. A batch of a save another replaced, or out of order, is `material_save_changed`.
 */
route('PUT', '/materials/:id/sections', 'content.write', here, requestBodyLimit(materialBatchBodyBytes, 'material_batch_too_large'), async c => {
  const id = idParam(c, 'id')
  const result = await store(c).writeSections(id, await parsed(c, materialSectionBatch))
  if (result === 'changed') return fail(c, 'material_save_changed', 409)
  if (result === 'duplicate') return badRequest()
  return result ? c.json(result) : unchanged(c, async () => false)
})

route('PUT', '/materials/:id/publication', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, publicationInput)
  return publicationAnswer(c, id, 'material', revision, await store(c).publish(id, revision), () => store(c).summary(id), async () => [])
})
route('DELETE', '/materials/:id/publication', 'content.publish', here, async c => {
  const material = await store(c).withdraw(idParam(c, 'id'))
  return material ? c.json({ material }) : notFound(c)
})
