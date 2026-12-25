import { Hono } from 'hono'
import { z } from 'zod'
import { collectionLimits, examLimits, practiceSetBatch, publicationInput, requestBodyLimits } from '@testready/shared'
import { organizationRoute, unsaved } from '../../access/routes'
import { publicationAnswer } from './publications'
import { fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idField, idParam, keysetCursor, notFound, optionalTrimmedField, parsed, parseValue, revisionField, sortCursor, trimmedField } from '../../platform/web/request'
import { ContentRepository } from './content'

/** Collections with their practice sets and exams, as their staff write and publish them. */
export const contentRoutes = new Hono<App>()
const route = organizationRoute(contentRoutes)
const store = (c: RequestContext) => new ContentRepository(c.get('scope'))
const bodySize = requestBodyLimit(requestBodyLimits.management)
const here = { param: 'id' }

const title = trimmedField(collectionLimits.title)
const about = { title, summary: optionalTrimmedField(collectionLimits.summaryChars), subjectId: idField.nullable() }
const bodies = {
  created: z.strictObject({ ...about, summary: about.summary.default(''), subjectId: about.subjectId.default(null) }),
  described: z.strictObject({ ...about, revision: revisionField }),
  accessNote: z.strictObject({ accessNote: z.string().trim().max(collectionLimits.accessNoteChars), revision: revisionField }),
  /** An exam: distinct practice sets of its collection, drawing at most `examLimits.questions` questions in all. */
  exam: z.strictObject({
    collectionId: idField, title: trimmedField(examLimits.title), minutes: z.number().int().min(1).max(examLimits.minutes), passPercent: z.number().int().min(1).max(examLimits.passPercent),
    sections: z.array(z.strictObject({ setId: idField, count: z.number().int().min(1).max(examLimits.questions) })).min(1)
      .refine(sections => new Set(sections.map(({ setId }) => setId)).size === sections.length)
      .refine(sections => sections.reduce((total, { count }) => total + count, 0) <= examLimits.questions),
    revision: revisionField.nullable(),
  }),
}

/** The collections the session works on; `?can=content.write` those it may save into, for a page that does. */
route('GET', '/collections', 'guarded', 'organization', async c =>
  c.json(await store(c).collections(sortCursor(c.req.query('cursor'), 2), parseValue(z.literal('content.write').nullable(), c.req.query('can') ?? null))))
route('POST', '/collections', 'content.write', 'organization', bodySize, async c => {
  const collection = await store(c).createCollection(await parsed(c, bodies.created))
  return collection ? c.json({ collection }, 201) : unsaved(c, 'content.write', c.get('scope').organization, { revision: null, current: async () => null })
})
route('GET', '/collections/:id', 'guarded', 'organization', async c => {
  const collection = await store(c).collection(idParam(c, 'id'))
  return collection ? c.json({ collection }) : notFound(c)
})
route('PUT', '/collections/:id', 'content.write', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision, ...details } = await parsed(c, bodies.described)
  const collection = await store(c).describeCollection(id, details, revision)
  return collection ? c.json({ collection }) : unsaved(c, 'content.write', id, { revision, current: () => store(c).collection(id) })
})
route('PUT', '/collections/:id/access-note', 'content.audience.write', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { accessNote, revision } = await parsed(c, bodies.accessNote)
  const collection = await store(c).setPaidNote(id, accessNote, revision)
  return collection ? c.json({ collection }) : unsaved(c, 'content.audience.write', id, { revision, current: () => store(c).collection(id) })
})
/** A collection has no draft: publishing opens it to its learners, and withdrawing closes it. */
for (const [method, open] of [['PUT', true], ['DELETE', false]] as const) {
  route(method, '/collections/:id/publication', 'content.publish', here, async c => {
    const collection = await store(c).setOpen(idParam(c, 'id'), open)
    return collection ? c.json({ collection }) : notFound(c)
  })
}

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
  const practiceSet = await store(c).savePracticeSet(id, batch)
  return practiceSet ? c.json({ practiceSet }) : unsaved(c, 'content.write', batch.revision === null ? batch.collectionId : id, { revision: batch.revision, current: () => store(c).practiceSetSummary(id) })
})
/** Releases the draft. A release is what attempts ask, so it is never withdrawn; the collection closes instead. */
route('PUT', '/practice-sets/:id/publication', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, publicationInput)
  return publicationAnswer(c, id, 'practiceSet', revision, await store(c).publishPracticeSet(id, revision), () => store(c).practiceSetSummary(id),
    async set => set.questionCount ? [] : [{ code: 'no_questions', item: { kind: 'set', id, title: set.title } }])
})

route('GET', '/collections/:id/exams', 'content.read', here, async c => c.json(await store(c).exams(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 2))))
route('GET', '/exams/:id', 'content.read', here, async c => {
  const exam = await store(c).exam(idParam(c, 'id'))
  return exam ? c.json({ exam }) : notFound(c)
})
route('PUT', '/exams/:id', 'guarded', 'organization', bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, ...input } = await parsed(c, bodies.exam)
  const exam = await store(c).saveExam(id, collectionId, input, revision)
  return exam ? c.json({ exam }) : unsaved(c, 'content.write', revision === null ? collectionId : id, { revision, current: () => store(c).exam(id) })
})
route('PUT', '/exams/:id/publication', 'content.publish', here, bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, publicationInput)
  return publicationAnswer(c, id, 'exam', revision, await store(c).publishExam(id, revision), () => store(c).exam(id), () => store(c).examProblems(id))
})
route('DELETE', '/exams/:id/publication', 'content.publish', here, async c => {
  const exam = await store(c).withdrawExam(idParam(c, 'id'))
  return exam ? c.json({ exam }) : notFound(c)
})

/** What was never published can be deleted. `content_in_use` says that it was, or that something still needs it. */
for (const [path, kind] of [['collections', 'collection'], ['practice-sets', 'set'], ['exams', 'exam'], ['materials', 'material']] as const) {
  route('DELETE', `/${path}/:id`, 'content.write', here, async c => await store(c).remove(kind, idParam(c, 'id')) ? c.body(null, 204) : fail(c, 'content_in_use', 409))
}
