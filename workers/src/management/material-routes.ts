import { Hono } from 'hono'
import { hasPermission, isCollectionManagementPermission, materialBatchBodyBytes, materialDraftInput, materialSectionBatch, requestBodyLimits } from '@testready/shared'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { MaterialRepository } from './material-repository'
import { hostedRoute, unchanged } from '../platform/authorization'
import { publicationBody } from '../learning/authoring-input'
import { materialFileRoutes } from '../catalog/material-files'
import { idParam, notFound, parsed } from '../platform/request'

export const materialRoutes = new Hono<App>()
const route = hostedRoute(materialRoutes)
const store = (c: RequestContext) => new MaterialRepository(c)
const bodySize = requestBodyLimit(requestBodyLimits.management)

/**
 * The answer to a content write: what it saved, or, when it saved nothing, 401/403 if the account lost access, 404 for a
 * collection, practice set, material or exam out of its reach, else 409.
 */
async function contentResult(c: RequestContext, saved: object | null, id: string,
  kind: Parameters<MaterialRepository['canAccessContent']>[2] = 'collection') {
  if (saved) return c.json(saved)
  const operation = c.get('operation')
  return unchanged(c, async account => !isCollectionManagementPermission(operation) || hasPermission(account, operation)
    || store(c).canAccessContent(id, operation, kind))
}

async function collectionRead(c: RequestContext, id: string, read: (management: MaterialRepository) => Promise<unknown>) {
  const management = store(c)
  return await management.canAccessContent(id, 'content.read')
    ? c.json(await read(management)) : notFound(c)
}

/** A collection's materials as their drafts, and the practice sets they may support; agents list them too (`list_collection_materials`). */
route('GET', '/collections/:id/materials', 'content.read', { agent: 'learning:read' }, async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, management => management.materials(id))
})

route('GET', '/materials/:id', 'content.read', async c => {
  const material = await store(c).material(idParam(c, 'id'))
  return material ? c.json({ material }) : notFound(c)
})

/** The originals of a collection's materials, stored before the draft that names them is saved. */
materialFileRoutes(route, '/collections/:id/material-files', 'content.write', collectionId => ({ collectionId }))

/**
 * Begins saving a collection material's draft with its details (`MaterialSave`); its sections follow in batches. A save of
 * an existing draft's details alone (`keepSections`) keeps its sections and answers the material's summary. Agents
 * save drafts too (the MCP `save_material` and `write_material_sections`); only people upload originals and publish.
 */
route('PUT', '/materials/:id', 'content.write', { agent: 'learning:author' }, bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, file, keepSections, ...details } = await parsed(c, materialDraftInput)
  if (keepSections) {
    if (revision === null) return badRequest()
    const material = await store(c).saveMaterialDetails(id, collectionId, details, file, revision)
    return contentResult(c, material && { material }, id, 'material')
  }
  const save = await store(c).saveMaterial(id, collectionId, details, file, revision)
  return contentResult(c, save, revision === null ? collectionId : id, revision === null ? 'collection' : 'material')
})

/**
 * A batch of a material's save in progress (`MaterialSectionBatch`): answers the sections written, and with the last the
 * material's summary. A batch of a save another replaced, or out of order, is `material_save_changed`.
 */
route('PUT', '/materials/:id/sections', 'content.write', { agent: 'learning:author' }, requestBodyLimit(materialBatchBodyBytes, 'material_batch_too_large'), async c => {
  const id = idParam(c, 'id')
  const result = await store(c).writeMaterialSections(id, await parsed(c, materialSectionBatch))
  if (result === 'changed') return fail(c, 'material_save_changed', 409)
  if (result === 'duplicate') return badRequest()
  return contentResult(c, result, id, 'material')
})

route('PATCH', '/materials/:id', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, publicationBody)
  const material = await store(c).publishMaterial(id, revision, action === 'withdraw')
  return contentResult(c, material && { material }, id, 'material')
})
