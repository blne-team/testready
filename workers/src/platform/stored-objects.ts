import { rasterImageType } from '@testready/shared'
import type { RequestContext } from './http'
import { notFound } from './request'

/** MIME type from the bytes of a supported raster image. The upload route bounds the body. */
export function rasterImageContentType(bytes: Uint8Array) {
  const type = rasterImageType(String.fromCharCode(...bytes.subarray(0, 12)))
  return type ? `image/${type}` : undefined
}

/**
 * Serves a private R2 object the caller has been authorized for, with HEAD and byte ranges so players can seek and read
 * pages without fetching the whole file. A missing object is `not_found`. The browser
 * keeps nothing unless the object can never change under its key, when `immutableForSeconds` lets it keep a copy.
 */
export async function serveStoredObject(c: RequestContext, bucket: R2Bucket, key: string, { immutableForSeconds }: { immutableForSeconds?: number } = {}) {
  const ranged = c.req.header('Range') && !c.req.header('If-Range')
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': immutableForSeconds ? `private, max-age=${immutableForSeconds}, immutable` : 'no-store',
  })
  if (c.req.method === 'HEAD') {
    const object = await bucket.head(key)
    if (!object) return notFound(c)
    object.writeHttpMetadata(headers)
    headers.set('Content-Length', String(object.size))
    headers.set('ETag', object.httpEtag)
    return new Response(null, { headers })
  }
  let object: R2ObjectBody | null
  try {
    object = await bucket.get(key, ranged ? { range: c.req.raw.headers } : undefined)
  } catch (error) {
    // R2 reports a range outside the object as error 10039.
    if (!(error instanceof Error) || !error.message.endsWith('(10039)')) throw error
    const head = await bucket.head(key)
    if (!head) return notFound(c)
    headers.set('Content-Range', `bytes */${head.size}`)
    return new Response(null, { status: 416, headers })
  }
  if (!object) return notFound(c)
  headers.set('ETag', object.httpEtag)
  object.writeHttpMetadata(headers)
  const range = object.range
  if (ranged && range && 'offset' in range && 'length' in range && range.offset !== undefined && range.length !== undefined) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`)
    headers.set('Content-Length', String(range.length))
    return new Response(object.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(object.size))
  return new Response(object.body, { headers })
}

/**
 * Removes the objects of `bucket` that nothing uses any longer. Uploads are stored before the write that names them, so an
 * object younger than `claimMs` is left for that write to claim; of the older ones, `keysInUse` names those still in use,
 * one listing page at a time.
 */
export async function sweepBucket(bucket: R2Bucket, keysInUse: (keys: string[]) => Promise<Set<string>>, claimMs: number) {
  const settled = Date.now() - claimMs
  let cursor: string | undefined
  do {
    const page = await bucket.list({ cursor })
    const settledKeys = page.objects.filter(object => object.uploaded.getTime() < settled).map(object => object.key)
    const used = settledKeys.length ? await keysInUse(settledKeys) : new Set<string>()
    const unused = settledKeys.filter(key => !used.has(key))
    if (unused.length) await bucket.delete(unused)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

/** The keys among `keys` that the SQL `query` returns as `key`, given the keys as a JSON array in its first parameter. */
export async function keysFound(db: D1Database, query: string, keys: string[]) {
  const { results } = await db.prepare(query).bind(JSON.stringify(keys)).all<{ key: string }>()
  return new Set(results.map(row => row.key))
}
