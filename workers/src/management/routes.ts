import { Hono } from 'hono'
import { z } from 'zod'
import { accountPermissions, accountStatuses, canonicalDraftQuestion, collectionLimits, collectionPreviewLimits, previewItemKinds, draftQuestionFields, requestBodyLimits, peopleLimits, collectionManagementPermissions, examLimits, groupManagementPermissions, hasPermission, learnerPermissions, missingPrerequisites, practiceSetLimits, questionImageSchema } from '@testready/shared'
import { type App, requestBodyLimit, type RequestContext } from '../platform/http'
import { ManagementRepository } from './repository'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { collectionOperations, hasOperation, type Operation } from '../platform/policy'
import { staffMaterialBody } from '../catalog/material-input'
import { materialDocumentUpload, serveMaterialDocument, storeMaterialDocument } from '../catalog/material-documents'
import { QuestionImages, questionImageUpload } from '../catalog/question-images'
import { idField, idParam, idsField, notFound, numberParam, parsed, parseValue, optionalTrimmedField, revisionField, trimmedField } from '../platform/request'

export const managerRoutes = new Hono<App>()
const route = hostedRoute(managerRoutes)
const store = (c: RequestContext) => new ManagementRepository(c)
const bodySize = requestBodyLimit(requestBodyLimits.management)
const materialBodySize = requestBodyLimit(requestBodyLimits.studyMaterial)

/**
 * The answer to a write that changed the record: what the write returns about it, or 204 when it returns nothing (`true`).
 * A write that changed nothing answers 401/403 if the account lost access, else 409.
 */
const changed = (c: RequestContext, saved: object | true) => saved === true ? c.body(null, 204) : c.json(saved)

async function result(c: RequestContext, saved: object | boolean | null, operation: Operation = c.get('operation')) {
  if (saved) return changed(c, saved)
  const authorization = await reauthorize(c, operation)
  return authorization.response ?? c.json({ error: 'management_conflict' }, 409)
}

/** `result` for content, which also answers 404 for a collection, practice set or material out of the account's reach. */
async function contentResult(c: RequestContext, saved: object | null, id: string,
  kind: Parameters<ManagementRepository['canAccessContent']>[2] = 'collection') {
  if (saved) return changed(c, saved)
  const operation = c.get('operation')
  const authorization = await reauthorize(c, operation)
  if (authorization.response) return authorization.response
  if (hasOperation(collectionOperations, operation) && !hasPermission(authorization.account, collectionOperations[operation]) &&
      !await store(c).canAccessContent(id, operation, kind)) return notFound(c)
  return c.json({ error: 'management_conflict' }, 409)
}

async function collectionRead(c: RequestContext, id: string, read: (management: ManagementRepository) => Promise<unknown>) {
  const management = store(c)
  return await management.canAccessContent(id, 'content.read')
    ? c.json(await read(management)) : notFound(c)
}

/**
 * The answer to an account action that did nothing: 401 or 403 when the actor lost access, else 404, so an account the
 * actor may not control, such as an owner, or one not in the state the action needs, looks like no account.
 */
async function accountNotControlled(c: RequestContext) {
  const authorization = await reauthorize(c, c.get('operation'))
  return authorization.response ?? notFound(c)
}

/**
 * The answer to suspending, reactivating or signing out an account: 204 when done, `accountNotControlled` when the actor
 * may not control it, else 409 for a status that was already so; revoking is idempotent, as an account without sessions
 * has none left to revoke.
 */
async function accountControlResult(c: RequestContext, id: string, operation: 'account.status' | 'account.revoke', done: boolean) {
  if (done) return c.body(null, 204)
  if (!await store(c).canControlAccount(id, operation)) return accountNotControlled(c)
  return operation === 'account.revoke' ? c.body(null, 204) : c.json({ error: 'management_conflict' }, 409)
}

/** A set of distinct permissions among `allowed`, in `allowed` order. */
const permissionsField = <const T extends string>(allowed: readonly T[]) => z.array(z.enum(allowed))
  .refine(permissions => new Set(permissions).size === permissions.length)
  .transform(permissions => allowed.filter(permission => permissions.includes(permission)))
/** Manager permissions to grant: each with the prerequisites it needs. */
const grantable = <const T extends string>(allowed: readonly T[]) => permissionsField(allowed)
  .refine(permissions => !missingPrerequisites(permissions).length)

const groupName = trimmedField(peopleLimits.groupName)
const revisionBody = z.strictObject({ revision: revisionField })

/**
 * A practice-set question as staff save it: its id, a draft question in canonical form, and an optional image uploaded to
 * the set's collection.
 */
const savedQuestion = z.strictObject({ id: idField, ...draftQuestionFields.shape, image: questionImageSchema.optional() })
  .transform(canonicalDraftQuestion)

const bodies = {
  group: z.strictObject({ name: groupName }),
  rename: z.strictObject({ expectedName: groupName, name: groupName }),
  enroll: z.strictObject({ account: trimmedField(peopleLimits.accountLookup) }),
  groupPermissions: z.strictObject({ permissions: permissionsField(learnerPermissions), revision: revisionField }),
  accountStatus: z.strictObject({ suspended: z.boolean() }),
  recovery: z.strictObject({ removeSignInMethods: z.boolean() }),
  invitation: z.strictObject({
    name: trimmedField(peopleLimits.accountName),
    email: z.string().trim().max(peopleLimits.email).pipe(z.email()).nullable(),
    groupIds: idsField(peopleLimits.invitationGroups),
  }),
  accountRole: z.strictObject({ role: z.enum(['manager', 'learner']), revision: revisionField }),
  accountPermissions: z.strictObject({ permissions: grantable(accountPermissions), revision: revisionField }),
  groupDelegation: z.strictObject({ permissions: grantable(groupManagementPermissions), revision: revisionField }),
  collectionDelegation: z.strictObject({ permissions: grantable(collectionManagementPermissions), revision: revisionField }),
  /** `groupIds` null keeps an existing collection's groups, for a manager who cannot see all of them. */
  collection: z.strictObject({
    title: trimmedField(collectionLimits.title),
    audience: z.enum(['signed_in', 'groups']),
    groupIds: idsField(collectionLimits.audienceGroups).nullable(),
    revision: revisionField.nullable(),
  }).refine(({ audience, groupIds, revision }) => groupIds === null
    ? audience === 'groups' && revision !== null
    : (audience === 'groups') === (groupIds.length > 0)),
  collectionStatus: z.strictObject({ action: z.enum(['publish', 'archive']), revision: revisionField }),
  /** A collection's whole preview at the collection's revision: its groups, and distinct items of its content. */
  collectionPreview: z.strictObject({
    groupIds: idsField(collectionPreviewLimits.groups),
    items: z.array(z.strictObject({ kind: z.enum(previewItemKinds), id: idField })).max(collectionPreviewLimits.items)
      .refine(items => new Set(items.map(({ kind, id }) => `${kind}:${id}`)).size === items.length),
    revision: revisionField,
  }),
  practiceSet: z.strictObject({
    collectionId: idField,
    title: trimmedField(practiceSetLimits.title),
    questions: z.array(savedQuestion).min(1).max(practiceSetLimits.questions)
      .refine(questions => new Set(questions.map(({ id }) => id)).size === questions.length)
      .transform(questions => JSON.stringify(questions))
      .refine(questions => new TextEncoder().encode(questions).length <= practiceSetLimits.bytes),
    revision: revisionField.nullable(),
  }),
  materialStatus: z.strictObject({ action: z.enum(['publish', 'withdraw']), revision: revisionField }),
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

route('GET', '/workspace', 'workspace', async c => c.json(await store(c).workspace()))
route('GET', '/audit', 'audit.read', async c => c.json({ events: await store(c).auditLog() }))
route('GET', '/accounts', 'directory.read', async c => {
  const cursor = c.req.query('cursor')
  const query = parseValue(optionalTrimmedField(peopleLimits.accountSearch), c.req.query('q') ?? '')
  const status = parseValue(z.enum(accountStatuses).nullable(), c.req.query('status') ?? null)
  return c.json(await store(c).accounts(query, cursor === undefined ? '' : parseValue(idField, cursor), status))
})

route('POST', '/accounts', 'account.invite', bodySize, async c => {
  const input = await parsed(c, bodies.invitation)
  const invitation = await store(c).invite(input, c.env.APP_ORIGIN)
  if (invitation === 'email_taken') return c.json({ error: 'email_taken' }, 409)
  return invitation ? c.json(invitation, 201) : result(c, null)
})

route('POST', '/accounts/:id/invitation', 'account.invite', async c => {
  const link = await store(c).renewInvitation(idParam(c, 'id'), c.env.APP_ORIGIN)
  return link ? c.json(link) : accountNotControlled(c)
})

route('DELETE', '/accounts/:id/invitation', 'account.invite', async c =>
  await store(c).revokeInvitation(idParam(c, 'id')) ? c.body(null, 204) : accountNotControlled(c))

route('POST', '/accounts/:id/recovery', 'account.recover', bodySize, async c => {
  const link = await store(c).recover(idParam(c, 'id'), await parsed(c, bodies.recovery), c.env.APP_ORIGIN)
  return link ? c.json(link) : accountNotControlled(c)
})

route('PUT', '/groups/:id', 'group.create', bodySize, async c => {
  const id = idParam(c, 'id')
  const { name } = await parsed(c, bodies.group)
  return result(c, await store(c).createGroup(id, name))
})

route(['PUT', 'DELETE'], '/groups/:id/members/:userId', 'group.enroll', async c => {
  const id = idParam(c, 'id')
  const userId = idParam(c, 'userId')
  return result(c, await store(c).membership(id, userId, c.req.method === 'PUT'))
})

route('PATCH', '/groups/:id', 'group.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { expectedName, name } = await parsed(c, bodies.rename)
  return result(c, await store(c).renameGroup(id, expectedName, name))
})

hostedRoute(managerRoutes, { hideForbidden: true })('DELETE', '/groups/:id', 'group.write', async c => {
  const id = idParam(c, 'id')
  return await store(c).deleteGroup(id) ? c.body(null, 204) : notFound(c)
})

route('GET', '/groups/:id/members', 'group.roster', async c => {
  const id = idParam(c, 'id')
  const cursor = c.req.query('cursor')
  return c.json(await store(c).members(id, cursor === undefined ? '' : parseValue(idField, cursor)))
})

route('POST', '/groups/:id/members', 'group.enroll', bodySize, async c => {
  const id = idParam(c, 'id')
  const { account } = await parsed(c, bodies.enroll)
  const enrolled = await store(c).enrollMember(id, account)
  if (enrolled === 'member') return c.json({ error: 'already_member' }, 409)
  return result(c, enrolled === 'added')
})

route('PUT', '/groups/:id/permissions', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { permissions, revision } = await parsed(c, bodies.groupPermissions)
  return result(c, await store(c).setGroupPermissions(id, permissions, revision))
})

route('PUT', '/accounts/:id/status', 'account.status', bodySize, async c => {
  const id = idParam(c, 'id')
  const { suspended } = await parsed(c, bodies.accountStatus)
  return accountControlResult(c, id, 'account.status', await store(c).accountStatus(id, suspended))
})

route('DELETE', '/accounts/:id/sessions', 'account.revoke', async c => {
  const id = idParam(c, 'id')
  return accountControlResult(c, id, 'account.revoke', await store(c).revokeSessions(id))
})

route('PUT', '/accounts/:id/role', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { role, revision } = await parsed(c, bodies.accountRole)
  return result(c, await store(c).accountRole(id, role, revision))
})

route('DELETE', '/accounts/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const accounts = store(c)
  if (await accounts.deleteAccount(id)) return c.body(null, 204)
  const authorization = await reauthorize(c, 'owner')
  if (authorization.response) return authorization.response
  return await accounts.accountExists(id) ? c.json({ error: 'cannot_delete_account' }, 409) : notFound(c)
})

route('PUT', '/accounts/:id/permissions', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { permissions, revision } = await parsed(c, bodies.accountPermissions)
  return result(c, await store(c).setPermissions(id, permissions, revision))
})

route('PUT', '/accounts/:id/group-delegations/:groupId', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const groupId = idParam(c, 'groupId')
  const { permissions, revision } = await parsed(c, bodies.groupDelegation)
  return result(c, await store(c).setGroupDelegation(id, { groupId, permissions }, revision))
})

route('PUT', '/accounts/:id/collection-delegations/:collectionId', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const collectionId = idParam(c, 'collectionId')
  const { permissions, revision } = await parsed(c, bodies.collectionDelegation)
  return result(c, await store(c).setCollectionDelegation(id, { collectionId, permissions }, revision))
})

route('PUT', '/collections/:id', 'content.edit', bodySize, async c => {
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

/** The collection's preview, and the content it can offer. */
route('GET', '/collections/:id/preview', 'content.read', async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, management => management.collectionPreview(id))
})

route('PUT', '/collections/:id/preview', 'content.audience', bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision, ...input } = await parsed(c, bodies.collectionPreview)
  return contentResult(c, await store(c).saveCollectionPreview(id, input, revision), id)
})

route('GET', '/collections/:id/resources', 'content.read', async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, async management => ({ resources: await management.drafts(id) }))
})

route('GET', '/resources/:id', 'content.read', async c => {
  const resource = await store(c).draft(idParam(c, 'id'))
  return resource ? c.json({ resource }) : notFound(c)
})

route('PUT', '/resources/:id', 'content.edit', requestBodyLimit(requestBodyLimits.practiceSet), async c => {
  const id = idParam(c, 'id')
  const { revision, ...input } = await parsed(c, bodies.practiceSet)
  const resource = await store(c).saveDraft(id, input, revision)
  return contentResult(c, resource && { resource }, revision === null ? input.collectionId : id, revision === null ? 'collection' : 'resource')
})

/** An image for a question of the collection's practice sets, stored before a draft names it; the id comes from the browser. */
route('PUT', '/collections/:id/question-images/:image', 'content.edit', questionImageUpload, c =>
  new QuestionImages(c).upload(idParam(c, 'id'), idParam(c, 'image')))

route('GET', '/question-images/:image', 'content.read', c => new QuestionImages(c).serveForStaff(idParam(c, 'image')))

route('POST', '/resources/:id/publish', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { revision } = await parsed(c, revisionBody)
  const resource = await store(c).publishDraft(id, revision)
  return contentResult(c, resource && { resource }, id, 'resource')
})

route('GET', '/collections/:id/materials', 'content.read', async c => {
  const id = idParam(c, 'id')
  return collectionRead(c, id, management => management.materials(id))
})

route('GET', '/materials/:id', 'content.read', async c => {
  const material = await store(c).material(idParam(c, 'id'))
  return material ? c.json({ material }) : notFound(c)
})

route('PUT', '/materials/:id', 'content.edit', materialBodySize, async c => {
  const id = idParam(c, 'id')
  const body = await parsed(c, staffMaterialBody)
  const { collectionId, revision, title, edition, sourceUrl, sections, bankSlugs } = body
  const material = await store(c).saveMaterial(id, collectionId, { title, edition, sourceUrl, sections, bankSlugs },
    'keepDocument' in body && body.keepDocument, revision)
  return contentResult(c, material && { material }, revision === null ? collectionId : id, revision === null ? 'collection' : 'material')
})

/**
 * A material's original document, such as a slide deck: uploaded as a PDF and attached to the draft at its revision. The
 * answer is the draft's summary at its new revision, with the document.
 */
route('PUT', '/materials/:id/document', 'content.edit', materialDocumentUpload, async c => {
  const id = idParam(c, 'id')
  const at = numberParam(c.req.query('revision'), 0)
  const management = store(c)
  const material = await storeMaterialDocument(c, id, async document => {
    const summary = await management.attachMaterialDocument(id, at, document)
    return summary && { ...summary, document }
  })
  return material ? c.json({ material }, 201) : contentResult(c, null, id, 'material')
})

route('GET', '/materials/:id/document', 'content.read', async c => {
  const id = idParam(c, 'id')
  const document = (await store(c).material(id))?.document
  return document ? serveMaterialDocument(c, id, document.id) : notFound(c)
})

route('PATCH', '/materials/:id', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, bodies.materialStatus)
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

route('PUT', '/exams/:id', 'content.edit', bodySize, async c => {
  const id = idParam(c, 'id')
  const { collectionId, revision, ...input } = await parsed(c, bodies.exam)
  const exam = await store(c).saveExam(id, collectionId, input, revision)
  return contentResult(c, exam && { exam }, revision === null ? collectionId : id, revision === null ? 'collection' : 'exam')
})

route('PATCH', '/exams/:id', 'content.publish', bodySize, async c => {
  const id = idParam(c, 'id')
  const { action, revision } = await parsed(c, bodies.materialStatus)
  const exam = await store(c).publishExam(id, revision, action === 'withdraw')
  return contentResult(c, exam && { exam }, id, 'exam')
})
