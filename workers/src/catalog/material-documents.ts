import { materialDocumentLimits, materialDocumentTypes, newId, type MaterialDocument } from '@testready/shared'
import { badRequest, requestBodyLimit, type Bindings, type RequestContext } from '../platform/http'
import { numberParam } from '../platform/request'
import { keysFound, serveStoredObject, sweepBucket } from '../platform/stored-objects'

/** The size limit of a document upload; `storeMaterialDocument` relies on it. */
export const materialDocumentUpload = requestBodyLimit(materialDocumentLimits.bytes)

/** A material document's key in the bucket: one object per upload, so a published revision's document never changes. */
const documentKey = (materialId: string, documentId: string) => `${materialId}/${documentId}`

/**
 * Stores the PDF in the request body as a new document of material `materialId` and attaches it with `commit`, which
 * answers what the route returns, or null when the material refused it. The browser reads the PDF to import its text, so
 * it names the page count in `?pages=`.
 */
export async function storeMaterialDocument<T>(c: RequestContext, materialId: string, commit: (document: MaterialDocument) => Promise<T | null>) {
  const bucket = c.env.MATERIAL_DOCUMENTS
  const pages = numberParam(c.req.query('pages'), 1)
  const contentType = materialDocumentTypes.find(type => type === c.req.header('Content-Type'))
  if (!contentType || pages > materialDocumentLimits.pages) return badRequest()
  const body = await c.req.arrayBuffer()
  if (String.fromCharCode(...new Uint8Array(body, 0, Math.min(5, body.byteLength))) !== '%PDF-') return badRequest()
  const document: MaterialDocument = { id: newId(), contentType, pages, bytes: body.byteLength }
  const key = documentKey(materialId, document.id)
  await bucket.put(key, body, { httpMetadata: { contentType: document.contentType } })
  // A rejected revision can be removed. An ambiguous D1 failure leaves the object for the cleanup to judge.
  const committed = await commit(document)
  if (committed === null) await bucket.delete(key)
  return committed
}

/** Serves a material's document once the caller has been authorized to read it. A stored document never changes. */
export function serveMaterialDocument(c: RequestContext, materialId: string, documentId: string) {
  return serveStoredObject(c, c.env.MATERIAL_DOCUMENTS, documentKey(materialId, documentId),
    { immutableForSeconds: materialDocumentLimits.browserCacheSeconds })
}

/** Removes stored documents that neither the draft nor the publication of their material names any longer. */
export function removeUnusedMaterialDocuments(env: Bindings) {
  return sweepBucket(env.MATERIAL_DOCUMENTS, keys => keysFound(env.DB, `SELECT m.id || '/' || d.value AS key FROM study_materials m,
    json_each(json_array(json_extract(m.draft, '$.document.id'), json_extract(m.publication, '$.document.id'))) d
    WHERE d.value IS NOT NULL AND m.id || '/' || d.value IN (SELECT value FROM json_each(?1))`, keys), materialDocumentLimits.claimMs)
}
