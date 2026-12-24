import { Hono } from 'hono'
import { z } from 'zod'
import { collectionLimits, examLimits, practiceSetBatch, requestBodyLimits, type Permission } from '@testready/shared'
import { organizationRoute, unsaved } from '../access/routes'
import { requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { idField, idParam, keysetCursor, notFound, parsed, parseValue, revisionField, sortCursor, trimmedField } from '../platform/request'
import { ContentRepository } from './content'

/** Collections with their practice sets and exams, as their staff write and publish them. */
export const contentRoutes = new Hono<App>()
const route = organizationRoute(contentRoutes)
const store = (c: RequestContext) => new ContentRepository(c.get('scope'))
const bodySize = requestBodyLimit(requestBodyLimits.management)
const here = { param: 'id' }

const title = trimmedField(collectionLimits.title)
const publication = z.strictObject({ action: z.enum(['publish', 'withdraw']), revision: revisionField })
const bodies = {
  created: z.strictObject({ title }),
  renamed: z.strictObject({ title, revision: revisionField }),
  paidNote: z.strictObject({ paidNote: z.string().trim().max(collectionLimits.paidNoteChars), revision: revisionField }),
  status: z.strictObject({ action: z.enum(['publish', 'archive']), revision: revisionField }),
  release: z.strictObject({ revision: revisionField }),
  /** An exam: distinct practice sets of its collection, drawing at most `examLimits.questions` questions in all. */
  exam: z.strictObject({
    collectionId: idField, title: trimmedField(examLimits.title), minutes: z.number().int().min(1).max(examLimits.minutes), passPercent: z.number().int().min(1).max(examLimits.passPercent),
    sections: z.array(z.strictObject({ setId: idField, count: z.number().int().min(1).max(examLimits.questions) })).min(1)
      .refine(sections => new Set(sections.map(({ setId }) => setId)).size === sections.length)
      .refine(sections => sections.reduce((total, { count }) => total + count, 0) <= examLimits.questions),
    revision: revisionField.nullable(),
  }),
}

/** The answer to a write: what it saved under `key`, or why it saved nothing (`unsaved`). */
const answer = (c: RequestContext, key: string, saved: object | null, permission: Permission, resource: string, status: 200 | 201 = 200) =>
  saved ? c.json({ [key]: saved }, status) : unsaved(c, permission, resource)

/** The collections the session works on; `?can=content.write` those it may save into, for a page that does. */
route('GET', '/collections', 'guarded', 'organization', async c =>
  c.json(await store(c).collections(sortCursor(c.req.query('cursor'), 2), parseValue(z.literal('content.write').nullable(), c.req.query('can') ?? null))))
route('POST', '/collections', 'content.write', 'organization', bodySize, async c =>
  answer(c, 'collection', await store(c).createCollection((await parsed(c, bodies.created)).title), 'content.write', c.get('scope').organization, 201))
route('GET', '/collections/:id', 'guarded', 'organization', async c => {
  const collection = await store(c).collection(idParam(c, 'id'))
  return collection ? c.json({ collection }) : notFound(c)
})
route('PUT', '/collections/:id', 'content.write', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const body = await parsed(c, bodies.renamed)
  return answer(c, 'collection', await store(c).renameCollection(id, body.title, body.revision), 'content.write', id)
})
route('PUT', '/collections/:id/paid-note', 'content.audience.write', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { paidNote, revision } = await parsed(c, bodies.paidNote)
  return answer(c, 'collection', await store(c).setPaidNote(id, paidNote, revision), 'content.audience.write', id)
})
route('PATCH', '/collections/:id', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, bodies.status)
  return answer(c, 'collection', await store(c).setPublished(id, action === 'publish', revision), 'content.publish', id)
})

route('GET', '/collections/:id/practice-sets', 'content.read', here, async c => c.json(await store(c).practiceSets(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 2))))
/** A practice set's draft and a page of its questions, after the page whose `nextCursor` the `cursor` query value is. */
route('GET', '/practice-sets/:id', 'content.read', here, async c => {
  const page = await store(c).practiceSet(idParam(c, 'id'), keysetCursor(c.req.query('cursor')))
  return page ? c.json(page) : notFound(c)
})
/** One request of a practice set's save (`practiceSetBatch`); a larger body is `practice_set_batch_too_large`. A new set is asked about at its collection. */
route('PUT', '/practice-sets/:id', 'guarded', 'organization', requestBodyLimit(requestBodyLimits.practiceSet, 'practice_set_batch_too_large'), async c => {
  const id = idParam(c, 'id')
  const batch = await parsed(c, practiceSetBatch)
  return answer(c, 'practiceSet', await store(c).savePracticeSet(id, batch), 'content.write', batch.revision === null ? batch.collectionId : id)
})
route('POST', '/practice-sets/:id/publish', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  return answer(c, 'practiceSet', await store(c).publishPracticeSet(id, (await parsed(c, bodies.release)).revision), 'content.publish', id)
})

route('GET', '/collections/:id/exams', 'content.read', here, async c => c.json(await store(c).exams(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 2))))
route('GET', '/exams/:id', 'content.read', here, async c => {
  const exam = await store(c).exam(idParam(c, 'id'))
  return exam ? c.json({ exam }) : notFound(c)
})
route('PUT', '/exams/:id', 'guarded', 'organization', bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, ...input } = await parsed(c, bodies.exam)
  return answer(c, 'exam', await store(c).saveExam(id, collectionId, input, revision), 'content.write', revision === null ? collectionId : id)
})
route('PATCH', '/exams/:id', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, publication)
  return answer(c, 'exam', await store(c).setExamPublished(id, action === 'publish', revision), 'content.publish', id)
})
