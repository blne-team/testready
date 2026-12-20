import { Hono } from 'hono'
import { z } from 'zod'
import { collectionAudiences, collectionLimits, collectionPreviewLimits, examLimits, hasPermission, isCollectionManagementPermission, materialBatchBodyBytes, materialDraftInput, materialSectionBatch, practiceSetBatch, previewItemKinds, requestBodyLimits } from '@testready/shared'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { ContentRepository } from './content-repository'
import { hostedRoute, unchanged } from '../platform/authorization'
import { publicationBody } from '../learning/authoring-input'
import { materialFileRoutes } from '../catalog/material-files'
import { QuestionImages } from '../catalog/question-images'
import { wholeUpload } from '../platform/stored-objects'
import { idField, idParam, idsField, keysetCursor, notFound, parsed, parseValue, revisionField, sortCursor, trimmedField } from '../platform/request'

export const contentRoutes = new Hono<App>()
const route = hostedRoute(contentRoutes)
const store = (c: RequestContext) => new ContentRepository(c)
const bodySize = requestBodyLimit(requestBodyLimits.management)

/**
 * The answer to a content write: what it saved, or, when it saved nothing, 401/403 if the account lost access, 404 for a
 * collection, practice set, material or exam out of its reach, else 409.
 */
async function contentResult(c: RequestContext, saved: object | null, id: string,
  kind: Parameters<ContentRepository['canAccessContent']>[2] = 'collection') {
  if (saved) return c.json(saved)
  const operation = c.get('operation')
  return unchanged(c, async account => !isCollectionManagementPermission(operation) || hasPermission(account, operation)
    || store(c).canAccessContent(id, operation, kind))
}

async function collectionRead(c: RequestContext, id: string, read: (management: ContentRepository) => Promise<unknown>) {
  const management = store(c)
  return await management.canAccessContent(id, 'content.read')
    ? c.json(await read(management)) : notFound(c)
}

const revisionBody = z.strictObject({ revision: revisionField })

const bodies = {
  /** `groupIds` null keeps an existing collection's groups, for a manager who cannot see all of them. */
  collection: z.strictObject({
    title: trimmedField(collectionLimits.title),
    audience: z.enum(collectionAudiences),
    groupIds: idsField(collectionLimits.audienceGroups).nullable(),
    revision: revisionField.nullable(),
  }).refine(({ audience, groupIds, revision }) => groupIds === null
    ? audience === 'groups' && revision !== null
    : (audience === 'groups') === (groupIds.length > 0)),
  collectionStatus: z.strictObject({ action: z.enum(['publish', 'archive']), revision: revisionField }),
  /**
   * A collection's whole preview at the collection's revision: its groups, distinct items of its content, and the note its
   * preview members read on its paid content.
   */
  collectionPreview: z.strictObject({
    groupIds: idsField(collectionPreviewLimits.groups),
    items: z.array(z.strictObject({ kind: z.enum(previewItemKinds), id: idField })).max(collectionPreviewLimits.items)
      .refine(items => new Set(items.map(({ kind, id }) => `${kind}:${id}`)).size === items.length),
    paidNote: z.string().trim().max(collectionPreviewLimits.paidNoteChars),
    revision: revisionField,
  }),
  /** An exam: distinct practice sets of its collection, drawing at most `examLimits.questions` questions in all. */
  exam: z.strictObject({
    collectionId: idField,
    title: trimmedField(examLimits.title),
    minutes: z.number().int().min(1).max(examLimits.minutes),
    passPercent: z.number().int().min(1).max(examLimits.passPercent),
    sections: z.array(z.strictObject({ slug: idField, count: z.number().int().min(1).max(examLimits.questions) }))
      .min(1).max(examLimits.sections)
      .refine(sections => new Set(sections.map(({ slug }) => slug)).size === sections.length)
      .refine(sections => sections.reduce((total, { count }) => total + count, 0) <= examLimits.questions),
    revision: revisionField.nullable(),
  }),
}

route('PUT', '/collections/:id', 'content.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision, ...input } = await parsed(c, bodies.collection)
  const collection = await store(c).saveCollection(id, input, revision)
  return contentResult(c, collection && { collection }, id)
})

route('PATCH', '/collections/:id', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, bodies.collectionStatus)
  const collection = await store(c).collectionStatus(id, revision, action === 'publish')
  return contentResult(c, collection && { collection }, id)
})

/** The collections the account may save content into, as Generate offers them; a narrow read instead of the workspace. */
route('GET', '/collections/writable', 'content.write', async c => c.json({ collections: await store(c).writableCollections() }))

/** The saved preview and labels of its selected items. */
route('GET', '/collections/:id/preview', 'content.read', async c => {
  const result = await store(c).collectionPreview(idParam(c, 'id'))
  return result ? c.json(result) : notFound(c)
})

const previewChoiceKind = z.enum(previewItemKinds)
route('GET', '/collections/:id/preview/choices', 'content.read', async c => {
  const id = idParam(c, 'id')
  const kind = parseValue(previewChoiceKind, c.req.query('kind'))
  const learning = parseValue(kind === 'module' ? idField : z.undefined(), c.req.query('learningId'))
  const cursor = sortCursor(c.req.query('cursor'), 2)
  return collectionRead(c, id, management => management.previewChoicePage(id, kind, learning ?? null, cursor))
})

route('PUT', '/collections/:id/preview', 'content.audience.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision, ...input } = await parsed(c, bodies.collectionPreview)
  return contentResult(c, await store(c).saveCollectionPreview(id, input, revision), id)
})

route('GET', '/collections/:id/practice-sets', 'content.read', async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, async management => ({ practiceSets: await management.drafts(id) }))
})

/** A practice set's draft and a page of its questions, after the page whose `nextCursor` the `cursor` query value is. */
route('GET', '/practice-sets/:id', 'content.read', async c => {
  const page = await store(c).draft(idParam(c, 'id'), keysetCursor(c.req.query('cursor')))
  return page ? c.json(page) : notFound(c)
})

/** One request of a practice set's save (`practiceSetBatch`); a larger body is `practice_set_batch_too_large`. */
route('PUT', '/practice-sets/:id', 'content.write', requestBodyLimit(requestBodyLimits.practiceSet, 'practice_set_batch_too_large'), async c => {
  const id = idParam(c, 'id')
  const batch = await parsed(c, practiceSetBatch)
  const practiceSet = await store(c).saveDraft(id, batch)
  return contentResult(c, practiceSet && { practiceSet }, batch.revision === null ? batch.collectionId : id, batch.revision === null ? 'collection' : 'practice_set')
})

/**
 * An image for a question of the collection's practice sets, stored before a draft names it; the id comes from the
 * browser. Staff and learners read it at `/catalog/images/:image`.
 */
route('PUT', '/collections/:id/question-images/:image', 'content.write', wholeUpload, c =>
  new QuestionImages(c).upload(idParam(c, 'id'), idParam(c, 'image')))

route('POST', '/practice-sets/:id/publish', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, revisionBody)
  const practiceSet = await store(c).publishDraft(id, revision)
  return contentResult(c, practiceSet && { practiceSet }, id, 'practice_set')
})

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

route('GET', '/collections/:id/exams', 'content.read', async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, management => management.exams(id))
})

route('GET', '/exams/:id', 'content.read', async c => {
  const exam = await store(c).exam(idParam(c, 'id'))
  return exam ? c.json({ exam }) : notFound(c)
})

route('PUT', '/exams/:id', 'content.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, ...input } = await parsed(c, bodies.exam)
  const exam = await store(c).saveExam(id, collectionId, input, revision)
  return contentResult(c, exam && { exam }, revision === null ? collectionId : id, revision === null ? 'collection' : 'exam')
})

route('PATCH', '/exams/:id', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, publicationBody)
  const exam = await store(c).publishExam(id, revision, action === 'withdraw')
  return contentResult(c, exam && { exam }, id, 'exam')
})
