import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { accountPermissions, collectionLimits, requestBodyLimits, peopleLimits, collectionManagementPermissions, findLocale, groupManagementPermissions, hasPermission, learnerPermissions, learningToolLimits, lessonLimits, managerPermissionPrerequisites, managerPermissions, practiceSetLimits, studyMaterialLimits, type LearningSpaceInput, type LessonInput, type Question, type StudyMaterialInput } from '@testready/shared'
import { badRequest, fields, identifier, integer, payload, textField, trimmedText, uuid, type App, requestBodyLimit, type RequestContext } from '../platform/http'
import { ManagementRepository } from './repository'
import { denied, hostedRoute, reauthorize } from '../platform/authorization'
import { allows, collectionOperations, hasOperation, type Operation } from '../platform/policy'
import { readDraftQuestion } from '../catalog/draft-question'
import { SESSION_COOKIE } from '../platform/identity'
import { learnerModel } from '../ai/access'
import { mediaUploadLimit, playLessonMedia, readLessonMedia, storeLessonMedia } from '../learning/lesson-media'

export const managerRoutes = new Hono<App>()
const route = hostedRoute(managerRoutes)
const store = (c: RequestContext) => new ManagementRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
const collectionId = /^[a-z0-9:-]{1,100}$/i
const bodySize = requestBodyLimit(requestBodyLimits.management)
const materialBodySize = requestBodyLimit(requestBodyLimits.studyMaterial)
async function result(c: RequestContext, changed: boolean, operation: Operation = c.get('operation')) {
  if (changed) return c.body(null, 204)
  const authorization = await reauthorize(c, operation)
  return authorization.response ?? c.json({ error: 'management_conflict' }, 409)
}

async function contentResult(c: RequestContext, changed: boolean, id: string,
  kind: Parameters<ManagementRepository['canAccessContent']>[2] = 'collection') {
  if (changed) return c.body(null, 204)
  const operation = c.get('operation')
  const authorization = await reauthorize(c, operation)
  if (authorization.response) return authorization.response
  if (hasOperation(collectionOperations, operation) && !hasPermission(authorization.account, collectionOperations[operation]) &&
      !await store(c).canAccessContent(id, operation, kind)) return c.json({ error: 'not_found' }, 404)
  return c.json({ error: 'management_conflict' }, 409)
}

async function collectionRead(c: RequestContext, id: string, read: (management: ManagementRepository) => Promise<unknown>) {
  const management = store(c)
  return await management.canAccessContent(id, 'content.read')
    ? c.json(await read(management)) : c.json({ error: 'not_found' }, 404)
}

async function accountControlResult(c: RequestContext, accounts: ManagementRepository, id: string,
  operation: 'account.status' | 'account.revoke', changed: boolean) {
  if (changed) return c.body(null, 204)
  const authorization = await reauthorize(c, operation)
  if (authorization.response) return authorization.response
  if (!await accounts.canControlAccount(id, operation)) return c.json({ error: 'not_found' }, 404)
  return operation === 'account.revoke' ? c.body(null, 204) : c.json({ error: 'management_conflict' }, 409)
}


function revision(value: unknown) {
  return value === null ? null : integer(value, 0)
}

function selectPermissions<T extends string>(permissions: unknown, allowed: readonly T[]) {
  if (!Array.isArray(permissions) || permissions.length > allowed.length) return badRequest()
  const selected = allowed.filter(permission => permissions.includes(permission))
  return selected.length === permissions.length ? selected : badRequest()
}

function draftQuestions(value: unknown): Question[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > practiceSetLimits.questions) badRequest()
  const questions = value.map(item => {
    const input = fields(item)
    const question = readDraftQuestion(input)
    if (!question) return badRequest()
    return { id: textField(input.id, identifier), ...question }
  })
  if (new Set(questions.map(question => question.id)).size !== questions.length) badRequest()
  return questions
}

route('GET', '/workspace', 'workspace', async c => c.json(await store(c).workspace()))
route('GET', '/audit', 'audit.read', async c => c.json({ events: await store(c).auditLog() }))
route('GET', '/accounts', 'directory.read', async c => {
  const after = c.req.query('after')
  const query = trimmedText(c.req.query('q') ?? '', peopleLimits.accountSearch, true)
  return c.json(await store(c).accounts(query, after === undefined ? '' : textField(after, uuid)))
})

route('PUT', '/groups/:id', 'group.create', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  return result(c, await store(c).createGroup(id, trimmedText(body.name, peopleLimits.groupName)))
})

route(['PUT', 'DELETE'], '/groups/:id/members/:userId', 'group.enroll', async c => {
  const id = textField(c.req.param('id'), uuid)
  const userId = textField(c.req.param('userId'), uuid)
  return result(c, await store(c).membership(id, userId, c.req.method === 'PUT'))
})

route('PATCH', '/groups/:id', 'group.rename', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  return result(c, await store(c).renameGroup(id, trimmedText(body.expectedName, peopleLimits.groupName), trimmedText(body.name, peopleLimits.groupName)))
})

route('GET', '/groups/:id/members', 'group.roster', async c => {
  const id = textField(c.req.param('id'), uuid)
  const after = c.req.query('after')
  return c.json(await store(c).members(id, after === undefined ? '' : textField(after, uuid)))
})

route('POST', '/groups/:id/members', 'group.enroll', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  return result(c, await store(c).enrollMember(id, trimmedText(body.account, peopleLimits.accountLookup)))
})

route('PUT', '/groups/:id/permissions', 'owner', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const { permissions, revision: expected } = await payload(c)
  return result(c, await store(c).setGroupPermissions(id, selectPermissions(permissions, learnerPermissions), integer(expected, 0)))
})

route('PATCH', '/accounts/:id', 'directory.read', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const actor = c.get('actor')
  const accounts = store(c)
  switch (body.action) {
    case 'suspend':
    case 'reactivate':
      if (!allows(actor, 'account.status')) return denied(c)
      return accountControlResult(c, accounts, id, 'account.status', await accounts.accountStatus(id, body.action === 'suspend'))
    case 'revoke_sessions':
      if (!allows(actor, 'account.revoke')) return denied(c)
      return accountControlResult(c, accounts, id, 'account.revoke', await accounts.revokeSessions(id))
    case 'grant_manager':
    case 'remove_manager':
      if (!allows(actor, 'owner')) return denied(c)
      return result(c, await accounts.accountRole(id, body.action === 'grant_manager' ? 'manager' : 'learner', integer(body.revision, 0)), 'owner')
    default: return badRequest()
  }
})

route('DELETE', '/accounts/:id', 'owner', async c => {
  const id = textField(c.req.param('id'), uuid)
  const accounts = store(c)
  if (await accounts.deleteAccount(id)) return c.body(null, 204)
  const authorization = await reauthorize(c, 'owner')
  if (authorization.response) return authorization.response
  return await accounts.accountExists(id) ? c.json({ error: 'cannot_delete_account' }, 409) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/accounts/:id/permissions', 'owner', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const { permissions, revision, ...extra } = await payload(c)
  if (Object.keys(extra).length) return badRequest()
  const selected = selectPermissions(permissions, accountPermissions)
  if (managerPermissions.some(permission => selected.includes(permission) &&
    managerPermissionPrerequisites[permission]?.some(prerequisite => !selected.includes(prerequisite)))) return badRequest()
  return result(c, await store(c).setPermissions(id, selected, integer(revision, 0)))
})

route('PUT', '/accounts/:id/group-delegations/:groupId', 'owner', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const groupId = textField(c.req.param('groupId'), uuid)
  const body = await payload(c)
  const permissions = selectPermissions(body.permissions, groupManagementPermissions)
  if (permissions.length && !permissions.includes('groups.read')) return badRequest()
  return result(c, await store(c).setGroupDelegation(id, { groupId, permissions }, integer(body.revision, 0)))
})

route('PUT', '/accounts/:id/collection-delegations/:collectionId', 'owner', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const collection = textField(c.req.param('collectionId'), collectionId)
  const body = await payload(c)
  const permissions = selectPermissions(body.permissions, collectionManagementPermissions)
  if (permissions.some(permission => managerPermissionPrerequisites[permission]?.some(required =>
    !permissions.some(current => current === required)))) return badRequest()
  return result(c, await store(c).setCollectionDelegation(id, { collectionId: collection, permissions }, integer(body.revision, 0)))
})

route('PUT', '/collections/:id', 'content.edit', bodySize, async c => {
  const id = textField(c.req.param('id'), collectionId)
  const { title, audience, groupIds, revision: expected } = await payload(c)
  if (audience !== 'signed_in' && audience !== 'groups') return badRequest()
  if (groupIds === null) {
    if (audience !== 'groups' || expected === null) return badRequest()
    return contentResult(c, await store(c).saveCollection(id, { title: trimmedText(title, collectionLimits.title), audience, groupIds: null }, revision(expected)), id)
  }
  if (!Array.isArray(groupIds) || groupIds.length > collectionLimits.audienceGroups) return badRequest()
  const groups = [...new Set(groupIds.map(group => textField(group, uuid)))]
  if (audience === 'groups' ? !groups.length : groups.length) return badRequest()
  return contentResult(c, await store(c).saveCollection(id, { title: trimmedText(title, collectionLimits.title), audience, groupIds: groups }, revision(expected)), id)
})

route('PATCH', '/collections/:id', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), collectionId)
  const body = await payload(c)
  if (body.action !== 'publish' && body.action !== 'archive') return badRequest()
  return contentResult(c, await store(c).collectionStatus(id, integer(body.revision, 0), body.action === 'publish'), id)
})

route('GET', '/collections/:id/resources', 'content.read', async c => {
  const id = textField(c.req.param('id'), collectionId)
  return collectionRead(c, id, async management => ({ resources: await management.drafts(id) }))
})

route('GET', '/resources/:id', 'content.read', async c => {
  const resource = await store(c).draft(textField(c.req.param('id'), uuid))
  return resource ? c.json({ resource }) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/resources/:id', 'content.edit', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const language = findLocale(body.locale)
  if (!language) return badRequest()
  const input = {
    collectionId: textField(body.collectionId, collectionId), title: trimmedText(body.title, practiceSetLimits.title),
    locale: language.code, questions: draftQuestions(body.questions),
  }
  const expected = revision(body.revision)
  return contentResult(c, await store(c).saveDraft(id, input, expected), expected === null ? input.collectionId : id, expected === null ? 'collection' : 'resource')
})

route('POST', '/resources/:id/publish', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  return contentResult(c, await store(c).publishDraft(id, integer(body.revision, 0)), id, 'resource')
})

route('GET', '/collections/:id/materials', 'content.read', async c => {
  const id = textField(c.req.param('id'), collectionId)
  return collectionRead(c, id, management => management.materials(id))
})

route('GET', '/materials/:id', 'content.read', async c => {
  const material = await store(c).material(textField(c.req.param('id'), uuid))
  return material ? c.json({ material }) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/materials/:id', 'content.edit', materialBodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const data = await payload(c)
  const locale = findLocale(data.locale)
  if (!locale || !Array.isArray(data.sections) || data.sections.length < 1 || data.sections.length > studyMaterialLimits.sections ||
      !Array.isArray(data.bankSlugs) || data.bankSlugs.length > studyMaterialLimits.banks) return badRequest()
  const sections = data.sections.map(raw => {
    const section = fields(raw)
    return { id: textField(section.id, uuid), locator: trimmedText(section.locator, studyMaterialLimits.locator,true), text: trimmedText(section.text, studyMaterialLimits.text) }
  })
  if (new Set(sections.map(section => section.id)).size !== sections.length ||
      sections.reduce((sum, section) => sum + section.text.length, 0) > studyMaterialLimits.text) return badRequest()
  const sourceUrl = trimmedText(data.sourceUrl, studyMaterialLimits.url,true)
  if (sourceUrl) {
    const url = URL.parse(sourceUrl)
    if (!url || url.protocol !== 'https:' || url.username || url.password) return badRequest()
  }
  const input: StudyMaterialInput = {
    title: trimmedText(data.title, studyMaterialLimits.title),
    locale: locale.code,
    edition: trimmedText(data.edition, studyMaterialLimits.edition,true),
    sourceUrl,
    sections,
    bankSlugs: [...new Set(data.bankSlugs.map(slug => textField(slug, identifier)))],
  }
  const collection = textField(data.collectionId, collectionId)
  const expected = revision(data.revision)
  return contentResult(c, await store(c).saveMaterial(id, collection, input, expected), expected === null ? collection : id, expected === null ? 'collection' : 'material')
})

route('PATCH', '/materials/:id', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  if (body.action !== 'publish' && body.action !== 'withdraw') return badRequest()
  return contentResult(c, await store(c).publishMaterial(id, integer(body.revision, 0), body.action === 'withdraw'), id, 'material')
})

route('GET', '/collections/:id/learning', 'content.read', async c => {
  const id = textField(c.req.param('id'), collectionId)
  return collectionRead(c, id, management => management.lessonWorkspace(id))
})

route('GET', '/collections/:id/learning/questions', 'content.read', async c => {
  const id = textField(c.req.param('id'), collectionId)
  const version = integer(Number(textField(c.req.query('version'), /^\d+$/)), 1)
  const locale = findLocale(c.req.query('locale'))
  if (!locale) return badRequest()
  return collectionRead(c, id, async management => ({ questions: await management.lessonQuestions(id, {
    slug: textField(c.req.query('slug'), identifier), locale: locale.code, version,
  }) }))
})

route('GET', '/lessons/:id', 'content.read', async c => {
  const lesson = await store(c).lesson(textField(c.req.param('id'), uuid))
  return lesson ? c.json({ lesson }) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/lessons/:id/media', 'content.edit', mediaUploadLimit, async c => {
  const id = textField(c.req.param('id'), uuid)
  const revision = integer(Number(textField(c.req.query('revision'), /^\d+$/)), 0)
  const management = store(c)
  if (!await management.canAccessContent(id, 'content.edit', 'lesson')) return c.json({ error: 'not_found' }, 404)
  return storeLessonMedia(c, id, media => management.attachLessonMedia(id, revision, media))
})

route('GET', '/lessons/:id/media/:media', 'content.read', async c => {
  const id = textField(c.req.param('id'), uuid)
  const media = textField(c.req.param('media'), uuid)
  const draft = await store(c).lesson(id)
  return draft?.media?.id === media ? playLessonMedia(c, id, media) : c.json({ error: 'not_found' }, 404)
})

function learningReferences(value: unknown) {
  if (!Array.isArray(value) || value.length > lessonLimits.references) return badRequest()
  const references = value.map(reference => {
    const ref = fields(reference)
    return { materialId: textField(ref.materialId, uuid), sectionId: textField(ref.sectionId, uuid), revision: integer(ref.revision, 0) }
  })
  if (new Set(references.map(ref => ref.materialId + ref.sectionId)).size !== references.length) return badRequest()
  return references
}

route('GET', '/learning-spaces/:id', 'content.read', async c => {
  const space = await store(c).learningSpace(textField(c.req.param('id'), uuid))
  return space ? c.json({ space }) : c.json({ error: 'not_found' }, 404)
})

route('PUT', '/learning-spaces/:id', 'content.edit', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const data = await payload(c)
  const locale = findLocale(data.locale)
  const position = integer(data.position, 1)
  if (!locale || position > lessonLimits.position) return badRequest()
  const input: LearningSpaceInput = {
    title: trimmedText(data.title, lessonLimits.title), locale: locale.code, position,
    description: trimmedText(data.description, lessonLimits.body,true), references: learningReferences(data.references),
  }
  const collection = textField(data.collectionId, collectionId)
  const expected = revision(data.revision)
  return contentResult(c, await store(c).saveLearningSpace(id, collection,
    data.parentId === null ? null : textField(data.parentId, uuid), input, expected), expected === null ? collection : id, expected === null ? 'collection' : 'space')
})

route('PATCH', '/learning-spaces/:id', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  if (body.action !== 'publish' && body.action !== 'withdraw') return badRequest()
  return contentResult(c, await store(c).learningSpaceStatus(id, integer(body.revision, 0), body.action === 'publish'), id, 'space')
})

route('PUT', '/lessons/:id', 'content.edit', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const data = await payload(c)
  const locale = findLocale(data.locale)
  if (!locale || !Array.isArray(data.links) || data.links.length > lessonLimits.links) return badRequest()
  const position = integer(data.position, 1)
  if (position > lessonLimits.position) return badRequest()
  const references = learningReferences(data.references)
  const links = data.links.map(link => {
    const row = fields(link)
    const url = URL.parse(trimmedText(row.url, lessonLimits.url))
    if (url?.protocol !== 'https:' || url.username || url.password) return badRequest()
    return { title: trimmedText(row.title, lessonLimits.title), url: url.href }
  })
  const practice = data.practice === null ? null : fields(data.practice)
  if (practice && (practice.locale !== locale.code || !Array.isArray(practice.questionIds) ||
      practice.questionIds.length > lessonLimits.questions)) return badRequest()
  const input: LessonInput = {
    title: trimmedText(data.title, lessonLimits.title), locale: locale.code, position, references, links,
    objectives: trimmedText(data.objectives, lessonLimits.objectives,true), body: trimmedText(data.body, lessonLimits.body,true),
    media: readLessonMedia(data.media ?? null),
    practice: practice && {
      slug: textField(practice.slug, identifier), version: integer(practice.version, 1), locale: locale.code,
      questionIds: [...new Set((practice.questionIds as unknown[]).map(question => textField(question, identifier)))],
    },
  }
  if (!input.body && !input.references.length && !input.links.length && !input.media) return badRequest()
  const collection = textField(data.collectionId, collectionId)
  const expected = revision(data.revision)
  return contentResult(c, await store(c).saveLesson(id, collection, textField(data.spaceId, uuid), input, expected), expected === null ? collection : id, expected === null ? 'collection' : 'lesson')
})

route('PATCH', '/lessons/:id', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  if (body.action !== 'publish' && body.action !== 'withdraw') return badRequest()
  return contentResult(c, await store(c).lessonStatus(id, integer(body.revision, 0), body.action === 'publish'), id, 'lesson')
})

route('PUT', '/collections/:id/tutor-guide', 'content.edit', bodySize, async c => {
  const id = textField(c.req.param('id'), collectionId)
  const body = await payload(c)
  return contentResult(c, await store(c).saveGuide(id, trimmedText(body.instructions, lessonLimits.guide), revision(body.revision)), id)
})

route('PATCH', '/collections/:id/tutor-guide', 'content.publish', bodySize, async c => {
  const id = textField(c.req.param('id'), collectionId)
  const body = await payload(c)
  if (body.action !== 'publish' && body.action !== 'withdraw') return badRequest()
  return contentResult(c, await store(c).guideStatus(id, integer(body.revision, 0), body.action === 'publish'), id)
})

route('POST', '/collections/:id/tutor-guide/preview', 'content.preview', bodySize, async c => {
  const id = textField(c.req.param('id'), collectionId)
  const body = await payload(c)
  const locale = findLocale(body.locale)
  if (!locale) return badRequest()
  const instructions = trimmedText(body.instructions, lessonLimits.guide)
  const question = trimmedText(body.question, learningToolLimits.queryChars)
  const management = store(c)
  if (!await management.canAccessContent(id, 'content.preview')) return c.json({ error: 'not_found' }, 404)
  const { complete, error } = await learnerModel(c.env, c.get('actor').id)
  if (error) return c.json({ error }, error === 'rate_limited' ? 429 : 503)
  const staff = await reauthorize(c, 'content.preview')
  if (staff.response) return staff.response
  if (!await management.canAccessContent(id, 'content.preview')) return c.json({ error: 'not_found' }, 404)
  const explanation = await complete.text({
    system: `Answer this staff test question in ${locale.name}. Use Markdown. Apply the draft teaching guide.\n${instructions}`,
    prompt: JSON.stringify({ question }), maxTokens: 1000,
  })
  const staffAfter = await reauthorize(c, 'content.preview')
  if (staffAfter.response) return staffAfter.response
  if (!await management.canAccessContent(id, 'content.preview')) return c.json({ error: 'not_found' }, 404)
  return c.json({ explanation })
})
