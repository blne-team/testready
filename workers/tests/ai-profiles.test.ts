import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { aiConfiguration, providerProfile, saveProfile, useModelProvider } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { toolResults } from './helpers/completion'
import {
  accessRevision, command, generation, group, mixedQuestions, owner, publishedPractice, reachShortAnswer, signedIn, sql, startAttempt, type TestAccount,
} from './helpers/fixtures'
import {
  deploymentKeys, modelProvider, otherProviderEndpoint, providerEndpoint, redirectingApiKey, replacementApiKey, staffApiKey,
} from './helpers/model-provider'
import { acceptedShortAnswer, workersAi } from './helpers/workers-ai'

const models = (cookie: string, body: object) => manage(cookie, '/ai/models', 'POST', body)
const check = (cookie: string, body: object) => manage(cookie, '/ai/test', 'POST', body)
const tutorQuestion = { query: 'series circuit', locale: 'en' }
const explain = (cookie: string, body: object = tutorQuestion) => call(`${api}/tools/explain`, { cookie, method: 'POST', body })
const generate = (cookie: string) => call(`${api}/tools/generate`, { cookie, method: 'POST', body: generation })
const aiManager = (subject: string, management: string[]) => signedIn(subject, { role: 'manager', management })

describe('deployment AI configuration', () => {
  it('defaults to the Workers AI model and lists deployment credentials without their secrets', async () => {
    const staff = await owner()
    const deployed = await aiConfiguration(staff.cookie)
    expect(deployed).toMatchObject({ revision: 0, settings: { provider: 'workers-ai', model: env.AI_MODEL } })
    expect(deployed.credentials.map(({ endpoint, name, source }: Record<string, string>) => ({ endpoint, name, source }))).toEqual([
      { endpoint: providerEndpoint, name: 'Primary', source: 'deployment' },
      { endpoint: providerEndpoint, name: 'Evaluation', source: 'deployment' },
    ])
    for (const secret of Object.values(deploymentKeys())) expect(JSON.stringify(deployed)).not.toContain(secret)
    expect(await json(await call(`${api}/tools/config`, { cookie: staff.cookie }))).toEqual({ model: env.AI_MODEL })

    expect(await json(await check(staff.cookie, { ...deployed.settings, revision: 0, reasoningEffort: 'medium', topP: 0.9 }))).toEqual({ ok: true })
    expect(workersAi.calls.at(-1)!.inputs).toMatchObject({ reasoning_effort: 'medium', top_p: 0.9 })
  })

  it('is read with ai.config.read and changed only with ai.config.write', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const unrelated = await aiManager('content-editor', ['content.read'])
    const profile = providerProfile(await aiConfiguration(staff.cookie))
    for (const cookie of [learner.cookie, unrelated.cookie]) {
      expect((await manage(cookie, '/ai')).status).toBe(403)
      expect((await call(`${api}/tools/config`, { cookie })).status).toBe(403)
    }
    expect((await manage(reader.cookie, '/ai')).status).toBe(200)
    expect((await manage(reader.cookie, '/workspace')).status).toBe(403)
    for (const response of [await saveProfile(reader.cookie, profile), await models(reader.cookie, profile), await check(reader.cookie, profile)]) {
      expect(response.status).toBe(403)
    }
    expect(modelProvider.calls).toEqual([])

    const permissions = (permissions: string[]) => manage(staff.cookie, `/accounts/${reader.id}/permissions`, 'PUT', { permissions, revision: 0 })
    expect((await permissions(['ai.config.write'])).status).toBe(400)
    const lab = await group('AI lab')
    expect((await manage(staff.cookie, `/accounts/${reader.id}/group-delegations/${lab}`, 'PUT', { permissions: ['ai.config.read'], revision: 0 })).status).toBe(400)
    await expect(sql("INSERT INTO management_grants (user_id, group_id, permission) VALUES (?, ?, 'ai.config.read')", reader.id, lab)).rejects.toThrow()
    await expectStatus(permissions(['ai.config.read', 'ai.config.write']), 204)
    expect((await saveProfile(reader.cookie, profile)).status).toBe(200)
  })

  it('lists only the groups a reader can see, without assignment rights', async () => {
    const staff = await owner()
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const lab = await group('AI lab')
    await group('Hidden group')
    expect((await aiConfiguration(reader.cookie)).groups).toEqual([])
    await expectStatus(manage(staff.cookie, `/accounts/${reader.id}/group-delegations/${lab}`, 'PUT', { permissions: ['groups.read'], revision: await accessRevision(reader.id) }), 204)
    expect((await aiConfiguration(reader.cookie)).groups.map((row: { id: string; canAssign: boolean }) => [row.id, row.canAssign])).toEqual([[lab, false]])
  })
})

describe('provider checks', () => {
  it('reject unapproved endpoints and credential mix-ups without contacting a provider', async () => {
    const staff = await owner()
    const configuration = await aiConfiguration(staff.cookie)
    expect(configuration.endpointPolicy).toEqual({ any: false, endpoints: [providerEndpoint, otherProviderEndpoint] })
    const profile = providerProfile(configuration)
    const evaluation = configuration.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    for (const body of [
      { ...profile, endpoint: 'https://unapproved.example/v1' },
      { ...profile, endpoint: providerEndpoint.replace('https:', 'http:') },
      { ...profile, endpoint: 'https://127.0.0.1/v1' },
      { ...profile, endpoint: `${providerEndpoint}?key=1` },
      { ...profile, newCredential: undefined, credentialId: evaluation, endpoint: otherProviderEndpoint },
      { ...profile, newCredential: undefined },
      { ...profile, credentialId: evaluation },
    ]) expect((await check(staff.cookie, body)).status).toBe(400)
    expect(modelProvider.calls).toEqual([])
  })

  it('use a deployment credential chosen by name', async () => {
    const staff = await owner()
    const configuration = await aiConfiguration(staff.cookie)
    const evaluation = configuration.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    const body = { ...providerProfile(configuration), newCredential: undefined, credentialId: evaluation }
    expect(await json(await models(staff.cookie, body))).toEqual({ models: ['test-model'] })
    expect(await json(await check(staff.cookie, body))).toEqual({ ok: true })
    expect(modelProvider.calls.map(entry => entry.key)).toEqual(Array(2).fill(`Bearer ${deploymentKeys().Evaluation}`))
  })

  it('treat a provider redirect or a rejected key as a failure and save nothing', async () => {
    const staff = await owner()
    const profile = providerProfile(await aiConfiguration(staff.cookie))
    expect((await models(staff.cookie, { ...profile, newCredential: { name: 'Redirect', apiKey: redirectingApiKey } })).status).toBe(502)
    expect(modelProvider.redirected).toBe(false)
    const invalid = { ...profile, newCredential: { name: 'Invalid', apiKey: 'invalid-key' } }
    expect(await json(await models(staff.cookie, invalid), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await json(await saveProfile(staff.cookie, invalid), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await aiConfiguration(staff.cookie)).toMatchObject({ revision: 0, settings: { provider: 'workers-ai' } })
  })
})

describe('AI profiles', () => {
  it('store a new credential encrypted and run every AI feature with the profile settings', async () => {
    const staff = await owner()
    const questions = await mixedQuestions(staff.cookie)
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit'] })
    const { profile, configuration } = await useModelProvider(staff.cookie)
    expect(configuration.revision).toBe(1)
    const stored = configuration.credentials.find((credential: { id: string }) => credential.id === configuration.settings.credentialId)
    expect(stored).toMatchObject({ endpoint: providerEndpoint, name: 'Staff key', source: 'stored' })
    expect(JSON.stringify(configuration)).not.toContain(staffApiKey)
    const encrypted = await env.DB.prepare('SELECT encrypted_keys FROM hosted_ai_endpoint_keys WHERE endpoint = ?').bind(providerEndpoint).first<string>('encrypted_keys')
    expect(encrypted).toBeTruthy()
    expect(encrypted).not.toContain(staffApiKey)
    expect((await saveProfile(staff.cookie, profile)).status).toBe(409)
    const retained = { ...configuration.settings, profileId: profile.profileId, name: profile.name, makeDefault: true, revision: 1 }
    expect((await saveProfile(staff.cookie, { ...retained, endpoint: otherProviderEndpoint })).status).toBe(400)
    expect(await json(await models(staff.cookie, retained))).toEqual({ models: ['test-model'] })

    modelProvider.calls = []
    expect((await json(await generate(staff.cookie))).questions[0].analysis).toBe('Generated by the configured provider.')
    expect((await json(await explain(staff.cookie))).explanation).toBe('Explanation from the configured provider.')
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1, locale: 'en' })
    const revision = await reachShortAnswer(learner.cookie, path, questions)
    const graded = await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, option: acceptedShortAnswer }))
    expect(graded.attempt.currentQuestion.feedback.aiFeedback).toBe('Graded by the configured provider.')
    expect(modelProvider.calls).toHaveLength(3)
    for (const { key, body } of modelProvider.calls) {
      expect(key).toBe(`Bearer ${staffApiKey}`)
      expect(body).toMatchObject({ model: 'test-model', max_tokens: 32000, top_p: 0.9, reasoning_effort: 'low' })
      expect(body).not.toHaveProperty('temperature')
    }
    expect(workersAi.calls.filter(entry => entry.inputs.messages[0].content.startsWith('You are a strict'))).toEqual([])
  })

  it('report a provider failure without changing the configuration', async () => {
    const staff = await owner()
    await signedIn('alice')
    const { configuration } = await useModelProvider(staff.cookie)
    modelProvider.script(() => new Response(null, { status: 503 }))
    expect(await json(await explain(staff.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
    expect((await aiConfiguration(staff.cookie)).revision).toBe(configuration.revision)
  })

  it('keep named profiles, switch the default and select a deployment credential', async () => {
    const staff = await owner()
    const deployed = await aiConfiguration(staff.cookie)
    const { profile: primary, configuration: first } = await useModelProvider(staff.cookie)
    const retained = { ...first.settings, profileId: primary.profileId, name: primary.name, makeDefault: true, revision: first.revision }
    expect(await json(await saveProfile(staff.cookie, { ...retained, credentialId: null, newCredential: { name: 'Staff key', apiKey: replacementApiKey } }), 400))
      .toEqual({ error: 'ai_credential_name_taken' })
    const backupId = crypto.randomUUID()
    const second = await json(await saveProfile(staff.cookie, {
      ...retained, profileId: backupId, name: 'Backup profile', model: 'backup-model', makeDefault: false,
      credentialId: null, newCredential: { name: 'Backup key', apiKey: replacementApiKey },
    }))
    expect(second).toMatchObject({ revision: 2, defaultProfileId: primary.profileId })
    const backup = second.profiles.find((profile: { id: string }) => profile.id === backupId)
    expect(backup.assigned).toBe(false)
    expect(second.credentials.find((credential: { id: string }) => credential.id === backup.credentialId).name).toBe('Backup key')

    const workers = { ...deployed.settings, profileId: crypto.randomUUID(), name: 'Workers profile', makeDefault: true, revision: 2 }
    const concurrent = await Promise.all([saveProfile(staff.cookie, workers), saveProfile(staff.cookie, workers)])
    expect(concurrent.map(response => response.status).sort()).toEqual([200, 409])
    const switched = await aiConfiguration(staff.cookie)
    expect(switched.settings.provider).toBe('workers-ai')
    expect(switched.profiles.find((profile: { id: string }) => profile.id === backupId)).toEqual(backup)

    await json(await saveProfile(staff.cookie, { ...backup, profileId: backupId, makeDefault: true, revision: 3 }))
    expect(modelProvider.calls.at(-1)!.key).toBe(`Bearer ${replacementApiKey}`)
    const evaluation = deployed.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    expect((await json(await saveProfile(staff.cookie, { ...backup, profileId: backupId, makeDefault: true, revision: 4, credentialId: evaluation }))).settings.credentialId).toBe(evaluation)
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${deploymentKeys().Evaluation}`, body: { model: 'backup-model' } })
    const audited = (await json(await manage(staff.cookie, '/audit'))).events.filter((event: { action: string }) => event.action === 'ai.configuration_updated')
    expect(audited.map((event: { detail: string }) => event.detail)).toEqual(['openai-compatible', 'openai-compatible', 'workers-ai', 'openai-compatible', 'openai-compatible'])
  })

  it('keep reading a profile stored before credentials were stored per endpoint', async () => {
    const staff = await owner()
    const { credentialId: _credential, ...settings } = (await aiConfiguration(staff.cookie)).settings
    const legacy = { ...settings, provider: 'openai-compatible', endpoint: providerEndpoint, model: 'test-model', timeoutSeconds: 30, retries: 0 }
    const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(env.AI_CONFIG_ENCRYPTION_KEY!), char => char.charCodeAt(0)), 'AES-GCM', false, ['encrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encoder = new TextEncoder()
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(providerEndpoint) }, key, encoder.encode(staffApiKey)))
    const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
    await env.DB.batch([
      env.DB.prepare('INSERT INTO hosted_ai_profiles (id, settings, encrypted_key) VALUES (?, ?, ?)').bind(providerEndpoint, JSON.stringify(legacy), `${base64(iv)}.${base64(ciphertext)}`),
      env.DB.prepare('INSERT INTO hosted_ai_settings (id, revision, active_profile) VALUES (1, 1, ?)').bind(providerEndpoint),
    ])
    const configuration = await aiConfiguration(staff.cookie)
    expect(configuration.credentials.find((credential: { id: string }) => credential.id === configuration.settings.credentialId).source).toBe('stored')
    expect(await json(await models(staff.cookie, { ...configuration.settings, revision: configuration.revision }))).toEqual({ models: ['test-model'] })
    expect(modelProvider.calls.at(-1)!.key).toBe(`Bearer ${staffApiKey}`)
  })
})

describe('group AI assignments', () => {
  const learnerPermissions = ['generate.run', 'search.view', 'search.explain', 'practice.view', 'practice.submit', 'practice.explain']

  async function routingFixture() {
    const staff = await owner()
    const questions = await mixedQuestions(staff.cookie)
    const practice = await publishedPractice(staff.cookie, questions)
    const { profile: primary, configuration } = await useModelProvider(staff.cookie)
    const retained = { ...configuration.settings, profileId: primary.profileId, name: primary.name, revision: configuration.revision }
    const backupId = crypto.randomUUID()
    const evaluation = configuration.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    await json(await saveProfile(staff.cookie, { ...retained, profileId: backupId, name: 'Backup profile', model: 'backup-model', makeDefault: false, credentialId: evaluation }))
    const [core, evaluator, outsider] = [await signedIn('ai-core-group'), await signedIn('ai-evaluation-group'), await signedIn('ai-unassigned')]
    const coreGroup = await group('Core model group', learnerPermissions, [core.id])
    const evaluationGroup = await group('Evaluation model group', learnerPermissions, [evaluator.id])
    const assign = async (actor: TestAccount, groupId: string, profileId: string | null, priority: number | null) =>
      manage(actor.cookie, `/ai/groups/${groupId}`, 'PUT', { profileId, priority, revision: (await aiConfiguration(staff.cookie)).revision })
    return { staff, questions, practice, primary, backupId, core, evaluator, outsider, coreGroup, evaluationGroup, assign }
  }

  const expectRoute = async (cookie: string, model: string, key: string, request = explain) => {
    await json(await request(cookie))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${key}`, body: { model } })
  }

  it('need ai.config.write and write access to the group', async () => {
    const { staff, primary, coreGroup, evaluationGroup, assign, outsider, backupId } = await routingFixture()
    expect((await assign(outsider, coreGroup, primary.profileId, 10)).status).toBe(403)
    const assigner = await aiManager('ai-assigner', ['ai.config.read', 'ai.config.write'])
    expect((await assign(assigner, coreGroup, primary.profileId, 10)).status).toBe(404)
    await sql("INSERT INTO management_grants (user_id, group_id, permission) VALUES (?1, ?2, 'groups.read'), (?1, ?2, 'groups.write')", assigner.id, coreGroup)
    expect((await aiConfiguration(assigner.cookie)).groups.map((row: { id: string; canAssign: boolean }) => [row.id, row.canAssign])).toEqual([[coreGroup, true]])
    expect((await assign(assigner, evaluationGroup, backupId, 20)).status).toBe(404)
    const assigned = await json(await assign(assigner, coreGroup, primary.profileId, 10))
    expect(assigned.groups[0].profileId).toBe(primary.profileId)
    expect(assigned.profiles.find((profile: { id: string }) => profile.id === primary.profileId).assigned).toBe(true)
    expect(await json(await assign(staff, evaluationGroup, backupId, 10), 400)).toEqual({ error: 'ai_priority_taken' })
    const stale = { profileId: backupId, priority: 20, revision: (await aiConfiguration(staff.cookie)).revision - 1 }
    expect((await manage(staff.cookie, `/ai/groups/${evaluationGroup}`, 'PUT', stale)).status).toBe(409)
  })

  it('route each learner to the profile of their highest-priority group', async () => {
    const { staff, questions, practice, primary, backupId, core, evaluator, outsider, coreGroup, evaluationGroup, assign } = await routingFixture()
    await json(await assign(staff, coreGroup, primary.profileId, 10))
    await json(await assign(staff, evaluationGroup, backupId, 20))
    const { Evaluation: evaluationKey } = deploymentKeys()

    await expectRoute(core.cookie, 'test-model', staffApiKey, generate)
    await expectRoute(core.cookie, 'test-model', staffApiKey)
    await expectRoute(evaluator.cookie, 'backup-model', evaluationKey!)
    await expectRoute(staff.cookie, 'test-model', staffApiKey)
    const { path } = await startAttempt(core.cookie, { slug: practice.resource, version: 1, locale: 'en' })
    const revision = await reachShortAnswer(core.cookie, path, questions)
    await json(await command(core.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, option: acceptedShortAnswer }))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${staffApiKey}`, body: { model: 'test-model' } })
    await json(await call(`${path}/explain`, { cookie: core.cookie, method: 'POST', body: { questionId: questions[4]!.id, locale: 'en' } }))
    expect(modelProvider.lastChat().body.model).toBe('test-model')

    const { turnId } = await json(await explain(evaluator.cookie))
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', coreGroup, evaluator.id)
    await expectRoute(evaluator.cookie, 'test-model', staffApiKey, cookie => explain(cookie, { ...tutorQuestion, followUp: { turnId, message: 'Why does that matter here?' } }))
    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', coreGroup, evaluator.id)

    await json(await assign(staff, coreGroup, null, null))
    await expectRoute(core.cookie, 'test-model', staffApiKey)
    expect((await explain(outsider.cookie)).status).toBe(403)
  })

  it('route a group to Workers AI with tool calling', async () => {
    const { staff, evaluator, evaluationGroup, assign } = await routingFixture()
    const workersProfile = crypto.randomUUID()
    const deployed = await aiConfiguration(staff.cookie)
    await json(await saveProfile(staff.cookie, { ...deployed.settings, provider: 'workers-ai', model: env.AI_MODEL, endpoint: null, credentialId: null,
      profileId: workersProfile, name: 'Workers profile', makeDefault: false, revision: deployed.revision }))
    await json(await assign(staff, evaluationGroup, workersProfile, 20))
    workersAi.script((_model, inputs) => {
      if (JSON.parse(inputs.messages[1]!.content as string).followUp?.message !== 'Use the Workers AI calculator.') return undefined
      const result = toolResults(inputs.messages).get('multiply')
      return result
        ? { content: `Calculated result: ${result.value}` }
        : { tool_calls: [{ id: 'multiply', type: 'function', function: { name: 'calculate', arguments: JSON.stringify({ operation: 'multiply', left: 3, right: 8 }) } }] }
    })
    const providerCalls = modelProvider.calls.length
    const reply = await json(await explain(evaluator.cookie))
    expect(reply.explanation).toMatch(/^Current follows/)
    const calculated = await json(await explain(evaluator.cookie, { ...tutorQuestion, followUp: { turnId: reply.turnId, message: 'Use the Workers AI calculator.' } }))
    expect(calculated.explanation).toBe('Calculated result: 24')
    expect(modelProvider.calls).toHaveLength(providerCalls)
  })
})

describe('credential rotation', () => {
  async function rotationFixture() {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const sharedModel = 'shared-key-model'
    const retained = { ...configuration.settings, name: 'Shared key profile', model: sharedModel, profileId: crypto.randomUUID(), makeDefault: false, revision: configuration.revision }
    const before = await json(await saveProfile(staff.cookie, retained))
    const rotate = (cookie: string, id: string) => manage(cookie, `/ai/credentials/${encodeURIComponent(id)}`, 'PUT', { revision: before.revision, apiKey: replacementApiKey })
    return { staff, profile, before, sharedModel, credential: configuration.settings.credentialId as string, rotate }
  }

  it('is limited to stored credentials and AI managers', async () => {
    const { staff, before, rotate, credential } = await rotationFixture()
    const learner = await signedIn('alice')
    expect((await rotate(learner.cookie, credential)).status).toBe(403)
    const deployment = before.credentials.find((option: { source: string }) => option.source === 'deployment').id
    expect((await rotate(staff.cookie, deployment)).status).toBe(404)
  })

  it('keeps the old key when a profile that uses it rejects the new key', async () => {
    const { staff, before, sharedModel, rotate, credential } = await rotationFixture()
    modelProvider.script((request, key) => key === replacementApiKey && request.model === sharedModel ? new Response(null, { status: 403 }) : undefined)
    expect(await json(await rotate(staff.cookie, credential), 502)).toEqual({ error: 'ai_provider_auth' })
    expect((await aiConfiguration(staff.cookie)).revision).toBe(before.revision)
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat().key).toBe(`Bearer ${staffApiKey}`)
  })

  it('probes every profile that uses the key, then replaces it once', async () => {
    const { staff, profile, before, sharedModel, rotate, credential } = await rotationFixture()
    modelProvider.calls = []
    const rotations = await Promise.all([rotate(staff.cookie, credential), rotate(staff.cookie, credential)])
    expect(rotations.map(response => response.status).sort()).toEqual([200, 409])
    const rotated = await rotations.find(response => response.ok)!.json<any>()
    expect(rotated.revision).toBe(before.revision + 1)
    expect(rotated.credentials).toEqual(before.credentials)
    expect(rotated.profiles).toEqual(before.profiles)
    expect(JSON.stringify(rotated)).not.toContain(replacementApiKey)
    expect(new Set(modelProvider.calls.map(entry => entry.body?.model))).toEqual(new Set([sharedModel, profile.model]))
    expect(modelProvider.calls.every(entry => entry.key === `Bearer ${replacementApiKey}`)).toBe(true)
    const audited = (await json(await manage(staff.cookie, '/audit'))).events.filter((event: { action: string }) => event.action === 'ai.credential_rotated')
    expect(audited.map((event: { targetId: string; detail: string }) => [event.targetId, event.detail])).toEqual([[credential, null]])
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat().key).toBe(`Bearer ${replacementApiKey}`)
  })
})
