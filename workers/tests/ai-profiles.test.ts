import { http } from 'msw'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { aiSystemPromptLimits, aiUsageLimits, organizationDefaults, hostedAiProfileLimits, hostedAiProviders, newId, pageLimits, requestBodyLimits, secondMs, type AiGroupAssignment, type ItemPage, type MemberAiAllowance } from '@testready/shared'
import { openCredential } from '../src/ai/text/credentials'
import { systemInstructions } from '../src/ai/text/model'
import { agentSession, asAgent } from './helpers/agents'
import { expectStatus, json } from './helpers/api'
import { messageText, requestTokens, systemPrompt, toolCall } from './helpers/completion'
import { count, sql, written } from './helpers/fixtures'
import { acceptedShortAnswer, defaultFeedback, modelProvider, otherProviderEndpoint, providerEndpoint, redirectingApiKey, replacementApiKey, staffApiKey } from './helpers/model-provider'
import { network } from './helpers/network'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'
import { aiOf, giveModel, profileOf, seeing, storeCredential, usedTokens, useTokens } from './helpers/organization-ai'
import { practising, publishSet, shown } from './helpers/practice'

/** An organization with a written question to practise, and what a member's answer to it brings: its request, or why it was not judged. */
async function writtenFixture() {
  const org = await organization()
  const collection = await org.collection()
  await org.open(collection)
  const question = { id: newId(), item: { prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText' as const, reference: 'A closed path is needed.' } } }
  const set = await publishSet(org, collection, [question])
  const answer = async (who: TestMember, text = acceptedShortAnswer) => {
    const learner = practising(org, who)
    const attempt = await learner.start({ kind: 'set', setId: set, mode: 'sequential' })
    return learner.send(attempt.id, attempt.revision, { type: 'answer', questionId: question.id, response: written(text) })
  }
  return { org, ai: aiOf(org), learner: await org.member('Alice', 'learner'), answer }
}
const models = (ai: ReturnType<typeof aiOf>, provider: string, credentialId: string) => ai.send('/models', 'POST', { provider, credentialId })
/** The settings of a profile without what only a save has. */
const tested = ({ name: _name, makeDefault: _default, ...settings }: ReturnType<typeof profileOf>) => settings
const languageOf = () => JSON.parse(messageText(modelProvider.lastChat().body.messages[1])).language

describe('the configuration', () => {
  it('starts empty, and is an organization\'s own', async () => {
    const [org, other] = [await organization(), await organization()]
    const empty = { revision: 0, defaultProfileId: null, available: false, credentials: [], profiles: [], media: [], dailyTokens: organizationDefaults.dailyTokens, systemPrompt: '' }
    expect(await aiOf(org).read()).toMatchObject(empty)
    const { id, credentialId } = await aiOf(org).profile()
    expect(await aiOf(org).read()).toMatchObject({ available: true, defaultProfileId: id, profiles: [{ id, credentialId, endpoint: providerEndpoint, groups: 0 }] })
    expect(await aiOf(other).read()).toMatchObject(empty)
    // Another organization's key is not there to be used, tried or named.
    const theirs = profileOf(credentialId)
    for (const response of [await aiOf(other).send(`/profiles/${newId()}`, 'PUT', theirs), await aiOf(other).send('/test', 'POST', tested(theirs)), await models(aiOf(other), 'openai-compatible', credentialId)]) {
      expect(await json(response, 400)).toEqual({ error: 'invalid_request' })
    }
    expect((await aiOf(other).send(`/credentials/${credentialId}`, 'DELETE')).status).toBe(404)
    expect(modelProvider.calls).toHaveLength(1)
  })

  it('is read with ai.config.read and changed only with ai.config.write', async () => {
    const org = await organization()
    await sql("INSERT INTO roles (id, organization_id, name, kind) VALUES (?, ?, 'Reader', 'general')", `reader-${org.id}`, org.id)
    await sql("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'ai.config.read')", `reader-${org.id}`)
    const [reader, learner, manager] = [await org.member('reader', `reader-${org.id}`), await org.member('learner', 'learner'), await org.member('manager', 'ai-manager')]
    const key = await aiOf(org, manager).key()
    expect((await org.call(learner, '/ai')).status).toBe(403)
    expect(JSON.stringify(await aiOf(org, reader).read())).not.toMatch(new RegExp(`${staffApiKey}|sealed`, 'i'))
    for (const [path, method, body] of [
      [`/profiles/${newId()}`, 'PUT', profileOf(key)], ['/test', 'POST', tested(profileOf(key))], ['/models', 'POST', { provider: 'openai-compatible', credentialId: key }],
      [`/credentials/${key}`, 'DELETE'], ['/daily-tokens', 'PUT', { dailyTokens: 1 }], ['/system-prompt', 'PUT', { systemPrompt: 'x' }],
    ] as [string, string, object?][]) expect((await aiOf(org, reader).send(path, method, body)).status, path).toBe(403)
    expect(modelProvider.calls).toEqual([])
  })

  it('keeps keys with people: an agent changes the rest as far as its roles go, and enters, replaces and deletes none', async () => {
    const org = await organization()
    const { credentialId } = await aiOf(org).profile()
    const { token } = await agentSession(org, org.owner)
    const as = (path: string, method: string, body?: object) => asAgent(token, `/orgs/${org.id}/ai${path}`, method, body)
    const { revision } = await json(await as('/daily-tokens', 'PUT', { dailyTokens: 5000, revision: (await json(await as('', 'GET'))).revision }))
    for (const [path, method, body] of [
      ['/credentials', 'POST', { revision, id: newId(), endpoint: otherProviderEndpoint, name: 'Mine', apiKey: 'key' }], [`/credentials/${credentialId}`, 'PUT', { revision, apiKey: 'key' }], [`/credentials/${credentialId}?revision=${revision}`, 'DELETE'],
    ] as [string, string, object?][]) expect((await as(path, method, body)).status, `${method} ${path}`).toBe(403)
    expect((await aiOf(org).read()).credentials).toHaveLength(1)
  })

  it('refuses a change over one it did not see, whole: a refused save leaves nothing behind', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const { id, ...profile } = await ai.profile()
    const { revision } = await ai.read()
    const saves = await Promise.all(['one', 'two'].map(name => ai.send(`/profiles/${id}`, 'PUT', { ...profile, name }, revision)))
    expect(saves.map(response => response.status).sort()).toEqual([200, 409])
    const now = await ai.read()
    expect(await json(await ai.send('/daily-tokens', 'PUT', { dailyTokens: 5 }, revision), 409)).toEqual({ error: 'management_conflict', current: now })
    expect((await org.audited()).filter(entry => entry.action === 'ai.profile_saved')).toHaveLength(2)
  })
})

describe('AI keys', () => {
  it('are stored only for approved endpoints, under a name of their own at the endpoint', async () => {
    const ai = aiOf(await organization())
    const add = (body: object) => ai.send('/credentials', 'POST', { id: newId(), endpoint: providerEndpoint, name: 'Shared', apiKey: staffApiKey, ...body })
    expect(await json(await add({ endpoint: 'https://unapproved.example/v1' }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
    for (const endpoint of [providerEndpoint.replace('https:', 'http:'), 'https://127.0.0.1/v1', `${providerEndpoint}?key=1`]) expect(await json(await add({ endpoint }), 400)).toMatchObject({ error: 'invalid_request' })
    expect((await add({ apiKey: 'has spaces' })).status).toBe(400)
    await json(await add({}))
    expect(await json(await add({}), 400)).toEqual({ error: 'ai_credential_name_taken' })
    await json(await add({ endpoint: otherProviderEndpoint }))
    expect(modelProvider.calls).toEqual([])
  })

  it('are sealed to their organization, record and endpoint', async () => {
    const org = await organization()
    const credentialId = await aiOf(org).key()
    const stored = (await env.DB.prepare('SELECT organization_id AS organization, endpoint, sealed_key AS sealedKey FROM ai_credentials WHERE id = ?').bind(credentialId).first<{ organization: string; endpoint: string; sealedKey: string }>())!
    expect(stored.sealedKey).not.toContain(staffApiKey)
    expect(await openCredential(env, { credentialId, ...stored })).toBe(staffApiKey)
    for (const moved of [{ credentialId: newId() }, { organization: newId() }, { endpoint: otherProviderEndpoint }]) await expect(openCredential(env, { credentialId, ...stored, ...moved })).rejects.toThrow('does not open')
    const audited = (await org.audited()).filter(entry => entry.action.startsWith('ai.'))
    expect(audited.map(entry => [entry.action, entry.target])).toEqual([['ai.credential_added', credentialId]])
    expect(JSON.stringify(audited)).not.toContain(staffApiKey)
  })

  it('are deleted only while no profile names them', async () => {
    const ai = aiOf(await organization())
    const { credentialId } = await ai.profile()
    expect(await json(await ai.send(`/credentials/${credentialId}`, 'DELETE'), 409)).toEqual({ error: 'ai_credential_in_use' })
    expect((await ai.send(`/credentials/${newId()}`, 'DELETE')).status).toBe(404)
    const unused = await ai.key()
    expect((await json(await ai.send(`/credentials/${unused}`, 'DELETE'))).credentials.map((key: { id: string }) => key.id)).toEqual([credentialId])
  })

  it('are replaced once every profile on them has answered with the new one', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    const { credentialId } = await ai.profile()
    await ai.profile({ credentialId, model: 'second-model', makeDefault: false })
    const before = await ai.read()
    const replace = (revision?: number) => ai.send(`/credentials/${credentialId}`, 'PUT', { apiKey: replacementApiKey }, revision)
    modelProvider.script((request, key) => key === replacementApiKey && request.model === 'second-model' ? new Response(null, { status: 403 }) : undefined)
    expect(await json(await replace(), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await ai.read()).toEqual(before)
    await json(await answer(learner))
    expect(modelProvider.lastChat().key).toBe(`Bearer ${staffApiKey}`)

    modelProvider.reset()
    expect((await Promise.all([replace(before.revision), replace(before.revision)])).map(response => response.status).sort()).toEqual([200, 409])
    expect(new Set(modelProvider.calls.map(entry => entry.body?.model))).toEqual(new Set(['test-model', 'second-model']))
    expect(modelProvider.calls.every(entry => entry.key === `Bearer ${replacementApiKey}`)).toBe(true)
    await json(await answer(learner))
    expect(modelProvider.lastChat().key).toBe(`Bearer ${replacementApiKey}`)
    expect(JSON.stringify(await org.audited())).not.toMatch(new RegExp(`${staffApiKey}|${replacementApiKey}`))
  })

  it('are not replaced under a profile whose model is no longer offered, which is unavailable', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    const { id } = await ai.profile()
    const credential = await storeCredential(org, staffApiKey, hostedAiProviders.openai.baseURL)
    await sql("UPDATE ai_profiles SET provider = 'openai', model = 'retired-model', credential_id = ? WHERE id = ?", credential, id)
    expect((await ai.read()).available).toBe(false)
    expect(await json(await answer(learner), 503)).toEqual({ error: 'ai_unavailable' })
    expect(await json(await ai.send(`/credentials/${credential}`, 'PUT', { apiKey: replacementApiKey }), 400)).toEqual({ error: 'ai_provider_settings' })
  })
})

describe('trying a provider', () => {
  it('refuses an endpoint the deployment no longer approves or that is not the provider\'s, without contacting anyone', async () => {
    const org = await organization()
    const ai = aiOf(org)
    for (const [credentialId, provider, error] of [
      [await storeCredential(org, staffApiKey, 'https://retired-provider.example/v1'), 'openai-compatible', 'ai_endpoint_unavailable'], [await storeCredential(org), 'openai', 'ai_endpoint_mismatch'],
    ] as const) {
      const profile = profileOf(credentialId, { provider })
      for (const response of [await ai.send(`/profiles/${newId()}`, 'PUT', profile), await ai.send('/test', 'POST', tested(profile)), await models(ai, provider, credentialId)]) expect(await json(response, 400)).toEqual({ error })
    }
    expect(modelProvider.calls).toEqual([])
    expect((await ai.read()).profiles).toEqual([])
  })

  it('answers what the provider lists, and takes a list of another shape for a failure', async () => {
    const org = await organization()
    const ai = aiOf(org)
    expect(await json(await models(ai, 'openai-compatible', await storeCredential(org)))).toEqual({ models: ['test-model'] })
    for (const [provider, list, invalid] of [['openai-compatible', 'data', { id: 42 }], ['google', 'models', { name: false }]] as const) {
      const endpoint = hostedAiProviders[provider].baseURL ?? providerEndpoint
      const credential = await storeCredential(org, staffApiKey, endpoint)
      let body: unknown
      network.use(http.get(`${endpoint}/models`, () => Response.json(body)))
      for (const payload of [{}, null, { [list]: [invalid] }, { [list]: {} }]) {
        body = payload
        expect(await json(await models(ai, provider, credential), 502)).toEqual({ error: 'ai_provider_failed' })
      }
      body = { [list]: [] }
      expect(await json(await models(ai, provider, credential))).toEqual({ models: [] })
    }
  })

  it('offers of NVIDIA\'s list only the models it knows, which read pictures when they can', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const endpoint = hostedAiProviders.nvidia.baseURL
    const credentialId = await storeCredential(org, staffApiKey, endpoint)
    network.use(http.get(`${endpoint}/models`, () => Response.json({ data: ['nvidia/nemotron-3.5-embed-1b', seeing[0], 'nvidia/nemotron-3.5-lightning-30b-a3b'].map(id => ({ id })) })))
    expect(await json(await models(ai, 'nvidia', credentialId))).toEqual({ models: ['nvidia/nemotron-3.5-lightning-30b-a3b', seeing[0]] })
    const learner = await org.member('Alice', 'learner-with-tutor')
    for (const [model, acceptsImages] of [['nvidia/nemotron-3.5-lightning-30b-a3b', false], [seeing[0], true]] as const) {
      await ai.profile({ provider: 'nvidia', credentialId, model })
      expect((await json(await org.call(learner, '/session'))).tutorModel).toEqual({ acceptsImages })
    }
  })

  it('says that an account has no such model, and that one did not begin to answer in time', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const profile = profileOf(await storeCredential(org), { timeoutSeconds: hostedAiProfileLimits.timeoutSeconds.min })
    const before = await ai.read()
    modelProvider.script(() => Response.json({ detail: 'Not found for account' }, { status: 404 }))
    expect(await json(await ai.send(`/profiles/${newId()}`, 'PUT', profile), 502)).toEqual({ error: 'ai_model_unavailable' })
    modelProvider.script(() => new Promise(resolve => { setTimeout(() => resolve({ content: 'Late.' }), (profile.timeoutSeconds + 1) * secondMs) }))
    expect(await json(await ai.send('/test', 'POST', tested(profile)), 502)).toEqual({ error: 'ai_provider_slow' })
    expect(await ai.read()).toEqual(before)
    // A provider that lists nothing has said nothing about a model.
    network.use(http.get(`${providerEndpoint}/models`, () => new Response(null, { status: 404 })))
    expect(await json(await models(ai, 'openai-compatible', profile.credentialId), 502)).toEqual({ error: 'ai_provider_failed' })
  })

  it('takes a redirect, a refused key and refused settings for a failure, says which, and saves nothing', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const [redirecting, invalid, valid] = [await storeCredential(org, redirectingApiKey), await storeCredential(org, 'invalid-key'), await storeCredential(org)]
    const before = await ai.read()
    const save = (credential: string) => ai.send(`/profiles/${newId()}`, 'PUT', profileOf(credential))
    expect(await json(await save(redirecting), 502)).toEqual({ error: 'ai_provider_failed' })
    expect(modelProvider.redirected).toBe(false)
    expect(await json(await save(invalid), 502)).toEqual({ error: 'ai_provider_auth' })
    modelProvider.script(() => Response.json({ error: { message: 'Unsupported parameter: top_p' } }, { status: 400 }))
    expect(await json(await save(valid), 400)).toEqual({ error: 'ai_provider_settings' })
    expect(await ai.read()).toEqual(before)
  })

  it('counts against the burst limit of the person, whose permission is asked again once the provider answered', async () => {
    const org = await organization()
    const manager = await org.member('manager', 'ai-manager')
    const credential = await storeCredential(org)
    modelProvider.duringNextInference(() => sql('DELETE FROM role_assignments WHERE principal_id = ?', manager.id))
    expect((await aiOf(org, manager).send('/test', 'POST', tested(profileOf(credential)))).status).toBe(404)
  })
})

describe('model profiles', () => {
  it('have names of their own, and are deleted only while neither the default nor a group\'s', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const first = await ai.profile()
    expect(await json(await ai.send(`/profiles/${newId()}`, 'PUT', { ...profileOf(first.credentialId), name: first.name.toUpperCase() }), 400)).toEqual({ error: 'ai_profile_name_taken' })
    const second = await ai.profile({ credentialId: first.credentialId, makeDefault: false })
    const group = await org.group('Evaluation')
    await json(await ai.send(`/groups/${group}`, 'PUT', { profileId: second.id, priority: 1, dailyTokens: 10 }))
    for (const { id } of [first, second]) expect(await json(await ai.send(`/profiles/${id}`, 'DELETE'), 409)).toEqual({ error: 'ai_profile_in_use' })
    await json(await ai.send(`/groups/${group}`, 'DELETE'))
    expect((await json(await ai.send(`/profiles/${second.id}`, 'DELETE'))).profiles.map((profile: { id: string }) => profile.id)).toEqual([first.id])
    expect((await ai.send(`/profiles/${second.id}`, 'DELETE')).status).toBe(404)
    expect((await org.audited()).slice(-4).map(entry => entry.action)).toEqual(['ai.profile_saved', 'ai.group_assigned', 'ai.group_unassigned', 'ai.profile_deleted'])
  })

  it('grade written answers with their settings and key, in the content language, within their token cap', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    expect((await json(await org.call(learner, '/session'))).tutorModel).toBeNull()
    expect(await json(await answer(learner), 503)).toEqual({ error: 'ai_unavailable' })
    const { id, ...profile } = await ai.profile()
    expect((await json(await org.call(learner, '/session'))).tutorModel).toEqual({ acceptsImages: false })
    const right = await json(await answer(learner))
    expect(shown(right.attempt.currentQuestion).feedback).toMatchObject({ correct: true, aiFeedback: defaultFeedback })
    expect(shown((await json(await answer(learner, 'No idea.'))).attempt.currentQuestion).feedback).toMatchObject({ correct: false })
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${staffApiKey}`, body: { model: 'test-model', top_p: 0.9 } })
    expect(modelProvider.lastChat().body).not.toHaveProperty('temperature')
    expect(languageOf()).toBe('English')
    expect(await usedTokens(org, learner.id)).toBe(2 * requestTokens)

    await sql("UPDATE organization_settings SET content_locale = 'fr' WHERE organization_id = ?", org.id)
    await json(await ai.send(`/profiles/${id}`, 'PUT', { ...profile, maxTokens: 600 }))
    await json(await answer(learner))
    expect(modelProvider.lastChat().body.max_tokens).toBe(600)
    expect(languageOf()).toBe('French')
  })

  it('leave an answer unjudged when the model fails, answers something else or is cut off, and count what it used', async () => {
    const { org, learner, answer } = await writtenFixture()
    await giveModel(org)
    for (const reply of [
      () => new Response(null, { status: 503 }), () => ({ content: '{"correct":true,"feedback":"Missing the tool."}' }),
      () => ({ tool_calls: [toolCall('verdict', 'submit_result', { correct: 'yes', feedback: 'Wrong type.' })] }),
      () => ({ tool_calls: [{ ...toolCall('verdict', 'submit_result'), function: { name: 'submit_result', arguments: '{"correct": tr' } }], finish_reason: 'length' as const }),
    ]) {
      modelProvider.script(reply)
      expect(await json(await answer(learner), 502)).toEqual({ error: 'ai_completion_failed' })
    }
    expect(await usedTokens(org, learner.id)).toBeGreaterThanOrEqual(3 * requestTokens)
    expect(await count('SELECT COUNT(*) AS count FROM attempt_answers WHERE organization_id = ?', org.id)).toBe(0)
  })
})

describe('the model and allowance of a group', () => {
  it('are those of the member\'s group that comes first, else the organization\'s', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    const [first, second] = [await ai.profile(), await ai.profile({ apiKey: replacementApiKey, model: 'backup-model', makeDefault: false })]
    const [core, evaluation] = [await org.group('Core', learner.id), await org.group('Evaluation', learner.id)]
    const assign = async (group: string, profileId: string, priority: number, dailyTokens = 50_000) => json(await ai.send(`/groups/${group}`, 'PUT', { profileId, priority, dailyTokens }))
    const runsOn = async (who: TestMember, model: string, key: string) => {
      await json(await answer(who))
      expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${key}`, body: { model } })
    }
    await assign(core, first.id, 20)
    await assign(evaluation, second.id, 10)
    await runsOn(learner, 'backup-model', replacementApiKey)
    await runsOn(await org.member('Bob', 'learner'), 'test-model', staffApiKey)
    // At the same priority the group with the lower id, made first, comes first.
    expect(core < evaluation).toBe(true)
    await assign(evaluation, second.id, 20)
    await runsOn(learner, 'test-model', staffApiKey)
    expect(await json(await org.call(org.owner, '/ai/groups'))).toEqual({ nextCursor: null, items: [
      { id: core, name: 'Core', profileId: first.id, priority: 20, dailyTokens: 50_000 }, { id: evaluation, name: 'Evaluation', profileId: second.id, priority: 20, dailyTokens: 50_000 },
    ] } satisfies ItemPage<AiGroupAssignment>)
    expect((await ai.read()).profiles.map(profile => profile.groups)).toEqual([1, 1])
    // A deleted group takes its assignment along.
    await expectStatus(org.call(org.owner, `/groups/${core}`, 'DELETE'), 204)
    await runsOn(learner, 'backup-model', replacementApiKey)
  })

  it('are given only to a group staff may see, with a profile that is there, and are listed a page at a time', async () => {
    const [org, other] = [await organization(), await organization()]
    const ai = aiOf(org)
    const { id: profileId } = await ai.profile()
    const assignment = { profileId, priority: 1, dailyTokens: 10 }
    const group = await org.group('Lab')
    for (const id of [newId(), await other.group('Theirs'), org.owner.id, await org.collection()]) expect((await ai.send(`/groups/${id}`, 'PUT', assignment)).status).toBe(404)
    expect((await ai.send(`/groups/${group}`, 'PUT', { ...assignment, profileId: newId() })).status).toBe(400)
    expect((await ai.send(`/groups/${group}`, 'DELETE')).status).toBe(404)
    // Someone who manages the AI and sees no groups finds none.
    await sql("INSERT INTO roles (id, organization_id, name, kind) VALUES (?, ?, 'Keys', 'general')", `keys-${org.id}`, org.id)
    for (const permission of ['ai.config.read', 'ai.config.write']) await sql('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)', `keys-${org.id}`, permission)
    const keys = await org.member('keys', `keys-${org.id}`)
    expect((await aiOf(org, keys).send(`/groups/${group}`, 'PUT', assignment)).status).toBe(404)
    await json(await ai.send(`/groups/${group}`, 'PUT', assignment))
    expect((await json(await org.call(keys, '/ai/groups'))).items).toEqual([])
    for (let index = 0; index < pageLimits.aiGroups; index++) {
      const id = await org.group(`Group ${index}`)
      await sql('INSERT INTO ai_group_assignments (organization_id, group_id, profile_id, priority, daily_tokens) VALUES (?, ?, ?, 2, 0)', org.id, id, profileId)
    }
    const page: ItemPage<AiGroupAssignment> = await json(await org.call(org.owner, '/ai/groups'))
    expect(page.items[0]!.id).toBe(group)
    const rest: ItemPage<AiGroupAssignment> = await json(await org.call(org.owner, `/ai/groups?cursor=${page.nextCursor}`))
    expect(new Set([...page.items, ...rest.items].map(item => item.id)).size).toBe(pageLimits.aiGroups + 1)
    expect(rest.nextCursor).toBeNull()
  })
})

describe('daily allowances', () => {
  const allowance = async (org: TestOrganization, who: string): Promise<MemberAiAllowance> => (await json(await org.call(org.owner, `/members/${who}`))).ai

  it('are the member\'s own, else their first group\'s, else the organization\'s, and stop only who used theirs up', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    const { id: profileId } = await ai.profile()
    await json(await ai.send('/daily-tokens', 'PUT', { dailyTokens: 3000 }))
    await useTokens(org, learner.id, 4000)
    expect(await allowance(org, learner.id)).toEqual({ own: null, effective: 3000, source: 'organization', usedToday: 4000 })
    expect(await json(await answer(learner), 429)).toEqual({ error: 'ai_daily_limit' })
    await json(await answer(await org.member('Bob', 'learner')))

    const [first, second] = [await org.group('First', learner.id), await org.group('Second', learner.id)]
    const assign = async (group: string, priority: number, dailyTokens: number) => json(await ai.send(`/groups/${group}`, 'PUT', { profileId, priority, dailyTokens }))
    await assign(first, 20, 2000)
    await assign(second, 5, 60_000)
    expect(await allowance(org, learner.id)).toMatchObject({ effective: 60_000, source: 'group' })
    await json(await answer(learner))
    await assign(second, 30, 60_000)
    expect(await json(await answer(learner), 429)).toEqual({ error: 'ai_daily_limit' })

    const set = (dailyTokens: number | null, expected: number | null) => org.call(org.owner, `/ai/members/${learner.id}`, 'PUT', { dailyTokens, expected })
    expect(await json(await set(70_000, null))).toMatchObject({ own: 70_000, effective: 70_000, source: 'member' })
    await json(await answer(learner))
    expect(await json(await set(5000, null), 409)).toMatchObject({ error: 'management_conflict', current: { own: 70_000 } })
    expect(await json(await set(null, 70_000))).toMatchObject({ own: null, effective: 2000, source: 'group' })
    expect((await org.audited()).filter(entry => entry.action === 'ai.member_allowance_changed').map(entry => [entry.target, JSON.parse(entry.detail!)])).toEqual([[learner.id, { dailyTokens: 70_000 }], [learner.id, { dailyTokens: null }]])

    // A new day starts from nothing, and the day before is forgotten.
    await sql('UPDATE ai_daily_usage SET day = day - 1 WHERE member_id = ?', learner.id)
    await json(await answer(learner))
    expect(await count('SELECT COUNT(*) AS count FROM ai_daily_usage WHERE member_id = ?', learner.id)).toBe(1)
    expect(await allowance(org, learner.id)).toMatchObject({ usedToday: requestTokens })
  })

  it('of nothing leave the member without a model, and what is left bounds an answer', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    await ai.profile()
    await json(await org.call(org.owner, `/ai/members/${learner.id}`, 'PUT', { dailyTokens: 0, expected: null }))
    expect((await json(await org.call(learner, '/session'))).tutorModel).toBeNull()
    expect(await json(await answer(learner), 503)).toEqual({ error: 'ai_unavailable' })
    await json(await org.call(org.owner, `/ai/members/${learner.id}`, 'PUT', { dailyTokens: 1100, expected: 0 }))
    await useTokens(org, learner.id, 1000)
    await json(await answer(learner))
    expect(modelProvider.lastChat().body.max_tokens).toBe(100)
    modelProvider.script(() => ({ tool_calls: [], finish_reason: 'length' }))
    expect(await json(await answer(learner), 429)).toEqual({ error: 'ai_daily_limit' })
  })

  it('of a member are set by staff who manage the AI and see its people', async () => {
    const org = await organization()
    const learner = await org.member('learner', 'learner')
    const [manager, people] = [await org.member('manager', 'ai-manager'), await org.member('people', 'people-manager')]
    const set = (who: TestMember, member: string, dailyTokens: number) => org.call(who, `/ai/members/${member}`, 'PUT', { dailyTokens, expected: null })
    expect((await set(people, learner.id, 5)).status).toBe(403)
    expect((await json(await org.call(people, `/members/${learner.id}`))).ai).toBeNull()
    expect((await set(manager, newId(), 5)).status).toBe(404)
    expect((await set(manager, (await organization()).owner.id, 5)).status).toBe(404)
    expect((await set(manager, learner.id, aiUsageLimits.maxDailyTokens + 1)).status).toBe(400)
    expect(await json(await set(manager, learner.id, 5))).toMatchObject({ own: 5 })
  })
})

describe('the system prompt', () => {
  it('leads the instructions of what a member asks and not of a connection test, trimmed and within its limit', async () => {
    const { org, ai, learner, answer } = await writtenFixture()
    await ai.profile()
    const save = (systemPrompt: unknown) => ai.send('/system-prompt', 'PUT', { systemPrompt })
    for (const invalid of ['x'.repeat(aiSystemPromptLimits.chars + 1), 5, null]) expect((await save(invalid)).status).toBe(400)
    const prompt = 'Learners are adult apprentices.'
    expect(await json(await save(`  ${prompt}\n`))).toMatchObject({ systemPrompt: prompt })
    await json(await answer(learner))
    expect(systemPrompt(modelProvider.lastChat().body).startsWith(`${systemInstructions(prompt, '')}Task: decide whether a student`)).toBe(true)
    await json(await ai.send('/test', 'POST', tested(profileOf((await ai.read()).credentials[0]!.id))))
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/^This is a connection test\./)
    // The longest saves in a body past the default limit: characters of three bytes, and control characters JSON writes in six.
    const longest = `${'学'.repeat(aiSystemPromptLimits.chars - 1500)}${'\u0001'.repeat(1500)}`
    expect(new TextEncoder().encode(JSON.stringify({ systemPrompt: longest })).length).toBeGreaterThan(requestBodyLimits.default)
    expect((await json(await save(longest))).systemPrompt).toBe(longest)
    await json(await save(''))
    await json(await answer(learner))
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/^Task: decide whether a student/)
    expect((await org.audited()).filter(entry => entry.action === 'ai.system_prompt_changed').map(entry => JSON.parse(entry.detail!).chars)).toEqual([prompt.length, aiSystemPromptLimits.chars, 0])
  })
})
