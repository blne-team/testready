import { http } from 'msw'
import { network } from './helpers/network'
import { env } from 'cloudflare:workers'
import { describe, expect, it, onTestFinished } from 'vitest'
import { openCredential } from '../src/ai/credentials'
import { addCredential, aiConfiguration, defaultProfile, providerProfile, saveProfile, spendAllowance, storeCredential, useModelProvider } from './helpers/ai'
import { account, api, call, expectStatus, json, manage } from './helpers/api'
import { aiSystemPromptLimits, aiUsageEstimate, aiUsageLimits, hostedAiProviders, newId, requestBodyLimits, tutorLimits } from '@testready/shared'
import { systemInstructions } from '../src/ai/model'
import { requestTokens, systemPrompt, toolCall } from './helpers/completion'
import {
  accessRevision, auditEvents, command, generation, group, mixedQuestions, owner, practising, publishedPractice, reachShortAnswer, searching, signedIn, sql, startAttempt, type TestAccount, unique, written,
} from './helpers/fixtures'
import {
  acceptedShortAnswer, defaultExplanation, defaultFeedback, modelProvider, otherProviderEndpoint, providerEndpoint, redirectingApiKey, replacementApiKey, staffApiKey,
} from './helpers/model-provider'
import { explainPractice, explainSearch, searchQuestion, turnReply } from './helpers/tutor'

/** Lists models for a key, as the editor does. */
const models = (cookie: string, { provider, credentialId, revision }: Record<string, unknown>) =>
  manage(cookie, '/ai/models', 'POST', { provider, credentialId, revision })
/** Tests a profile's settings, as the editor does before saving. */
const check = (cookie: string, { name: _name, makeDefault: _default, ...settings }: Record<string, unknown>) => manage(cookie, '/ai/test', 'POST', settings)
const explain = (cookie: string) => explainSearch(cookie)
const generate = (cookie: string) => call(`${api}/tools/generate`, { cookie, method: 'POST', body: generation })
const aiManager = (subject: string, management: string[]) => signedIn(subject, { role: 'manager', management })
const removeProfile = async (cookie: string, id: string, revision?: number) =>
  manage(cookie, `/ai/profiles/${id}?revision=${revision ?? (await aiConfiguration(cookie)).revision}`, 'DELETE')
const removeCredential = async (cookie: string, id: string, revision?: number) =>
  manage(cookie, `/ai/credentials/${id}?revision=${revision ?? (await aiConfiguration(cookie)).revision}`, 'DELETE')
/** Saves the site's system prompt at `revision` (the current one when omitted), as an AI configuration editor does. */
const saveSystemPrompt = async (cookie: string, systemPrompt: unknown, revision?: number) =>
  manage(cookie, '/ai/system-prompt', 'PUT', { systemPrompt, revision: revision ?? (await aiConfiguration(cookie)).revision })
/** Clears the site's system prompt once the current test finishes, for tests that set it. */
const clearSystemPrompt = (cookie: string) => onTestFinished(async () => { await json(await saveSystemPrompt(cookie, '')) })
/** Whether `system` begins with the site's system prompt `prompt`, in its own section ahead of the task's instructions. */
const ledBy = (system: string, prompt: string) => system.startsWith(systemInstructions(prompt, ''))
/** Puts the site default allowance back to the seeded one once the current test finishes, for tests that change it. */
const restoreDailyTokens = (cookie: string) => onTestFinished(async () => {
  const { revision } = await aiConfiguration(cookie)
  await json(await manage(cookie, '/ai/usage', 'PUT', { dailyTokens: aiUsageLimits.defaultDailyTokens, revision }))
})

describe('AI configuration', () => {
  it('starts unavailable, and lists stored keys without their secrets', async () => {
    const staff = await owner()
    // A site starts without a default profile; other tests in the file may have chosen one, so this test clears it and puts it back.
    const chosen = await env.DB.prepare('SELECT active_profile FROM hosted_ai_settings WHERE id = 1').first<string | null>('active_profile')
    await sql('UPDATE hosted_ai_settings SET active_profile = NULL WHERE id = 1')
    onTestFinished(() => sql('UPDATE hosted_ai_settings SET active_profile = ? WHERE id = 1', chosen).then(() => undefined))
    expect(await aiConfiguration(staff.cookie)).toMatchObject({ defaultProfileId: null, available: false })
    expect(await json(await explain(staff.cookie), 503)).toEqual({ error: 'ai_unavailable' })

    const name = unique('Staff key')
    const { id, configuration } = await addCredential(staff.cookie, { name })
    expect(configuration.credentials.find((credential: { id: string }) => credential.id === id))
      .toEqual({ id, endpoint: providerEndpoint, name, createdAt: expect.any(Number), updatedAt: expect.any(Number) })
    expect(JSON.stringify(configuration)).not.toContain(staffApiKey)
    expect(await json(await check(staff.cookie, providerProfile(configuration, id)))).toEqual({ ok: true })
    expect(modelProvider.lastChat().body).toMatchObject({ top_p: 0.9, tool_choice: { type: 'function', function: { name: 'submit_result' } } })
  })

  it('is read with ai.config.read and changed only with ai.config.write', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const unrelated = await aiManager('content-editor', ['content.read'])
    const { id: credentialId, configuration } = await addCredential(staff.cookie)
    const profile = providerProfile(configuration, credentialId)
    for (const cookie of [learner.cookie, unrelated.cookie]) {
      expect((await manage(cookie, '/ai')).status).toBe(403)
    }
    expect((await manage(reader.cookie, '/ai')).status).toBe(200)
    expect((await manage(reader.cookie, '/workspace')).status).toBe(403)
    for (const response of [
      await saveProfile(reader.cookie, newId(), profile), await models(reader.cookie, profile), await check(reader.cookie, profile),
      await manage(reader.cookie, '/ai/credentials', 'POST', { revision: configuration.revision, id: newId(), endpoint: providerEndpoint, name: 'Key', apiKey: staffApiKey }),
      await removeCredential(reader.cookie, credentialId),
    ]) expect(response.status).toBe(403)
    expect(modelProvider.calls).toEqual([])

    const permissions = (permissions: string[]) => manage(staff.cookie, `/accounts/${reader.id}/permissions`, 'PUT', { permissions, revision: 0 })
    expect((await permissions(['ai.config.write'])).status).toBe(400)
    const lab = await group(unique('AI lab'))
    expect((await manage(staff.cookie, `/accounts/${reader.id}/group-delegations/${lab}`, 'PUT', { permissions: ['ai.config.read'], revision: 0 })).status).toBe(400)
    await expectStatus(permissions(['ai.config.read', 'ai.config.write']), 200)
    expect((await saveProfile(reader.cookie, newId(), profile)).status).toBe(200)
  })

  it('lists only the groups a reader can see, without assignment rights', async () => {
    const staff = await owner()
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const lab = await group(unique('AI lab'))
    await group(unique('Hidden group'))
    expect((await aiConfiguration(reader.cookie)).groups).toEqual([])
    await expectStatus(manage(staff.cookie, `/accounts/${reader.id}/group-delegations/${lab}`, 'PUT', { permissions: ['groups.read'], revision: await accessRevision(reader.id) }), 200)
    expect((await aiConfiguration(reader.cookie)).groups.map((row: { id: string; canAssign: boolean }) => [row.id, row.canAssign])).toEqual([[lab, false]])
  })
})

describe('AI keys', () => {
  it('are stored only for approved endpoints, under a name unique for the endpoint', async () => {
    const staff = await owner()
    const { revision } = await aiConfiguration(staff.cookie)
    const add = (body: Record<string, unknown>) => manage(staff.cookie, '/ai/credentials', 'POST',
      { revision, id: newId(), endpoint: providerEndpoint, name: unique('Key'), apiKey: staffApiKey, ...body })
    expect(await json(await add({ endpoint: 'https://unapproved.example/v1' }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
    for (const endpoint of [providerEndpoint.replace('https:', 'http:'), 'https://127.0.0.1/v1', `${providerEndpoint}?key=1`]) {
      expect(await json(await add({ endpoint }), 400)).toMatchObject({ error: 'invalid_request' })
    }
    expect((await add({ apiKey: 'has spaces' })).status).toBe(400)
    const name = unique('Shared name')
    await json(await add({ name }))
    expect(await json(await add({ name, revision: revision + 1 }), 400)).toEqual({ error: 'ai_credential_name_taken' })
    await json(await add({ name, endpoint: otherProviderEndpoint, revision: revision + 1 }))
    expect((await add({ revision })).status).toBe(409)
    expect(modelProvider.calls).toEqual([])
  })

  it('are sealed to their record and endpoint', async () => {
    const staff = await owner()
    const { id } = await addCredential(staff.cookie)
    const stored = (await env.DB.prepare('SELECT endpoint, sealed_key AS sealedKey FROM ai_credentials WHERE id = ?').bind(id).first<{ endpoint: string; sealedKey: string }>())!
    expect(stored.sealedKey).not.toContain(staffApiKey)
    expect(await openCredential(env, { credentialId: id, ...stored })).toBe(staffApiKey)
    await expect(openCredential(env, { credentialId: newId(), ...stored })).rejects.toThrow('does not open')
    await expect(openCredential(env, { credentialId: id, ...stored, endpoint: otherProviderEndpoint })).rejects.toThrow('does not open')
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.credential_added')
    expect(audited.map(event => event.targetId)).toEqual([id])
    expect(JSON.stringify(audited)).not.toContain(staffApiKey)
  })

  it('are deleted only while no profile or media capability names them', async () => {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const { credentialId } = profile
    expect(await json(await removeCredential(staff.cookie, credentialId), 409)).toEqual({ error: 'ai_credential_in_use' })
    expect(await json(await removeCredential(staff.cookie, newId()), 404)).toEqual({ error: 'not_found' })
    const { id: unused } = await addCredential(staff.cookie)
    expect((await removeCredential(staff.cookie, unused, configuration.revision)).status).toBe(409)
    const after = await json(await removeCredential(staff.cookie, unused))
    expect(after.credentials.map((credential: { id: string }) => credential.id)).not.toContain(unused)
    expect((await auditEvents(staff.cookie)).filter(event => event.action === 'ai.credential_deleted').map(event => event.targetId)).toEqual([unused])
  })
})

describe('provider checks', () => {
  it('reject a key the site does not have, or whose endpoint the deployment no longer approves, without contacting a provider', async () => {
    const staff = await owner()
    const { id, configuration } = await addCredential(staff.cookie)
    const profile = providerProfile(configuration, id)
    expect((await check(staff.cookie, { ...profile, credentialId: newId() })).status).toBe(400)
    expect((await check(staff.cookie, { ...profile, provider: 'unknown' })).status).toBe(400)
    const retired = await storeCredential(staffApiKey, 'https://retired-provider.example/v1')
    const { revision } = await aiConfiguration(staff.cookie)
    expect(await json(await check(staff.cookie, { ...profile, credentialId: retired, revision }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
    expect(await json(await models(staff.cookie, { ...profile, credentialId: retired, revision }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
    expect(modelProvider.calls).toEqual([])
  })

  it('requires the fixed provider root for a profile, a connection test and a model listing', async () => {
    const { cookie } = await owner()
    const { id, configuration } = await addCredential(cookie)
    const profile = providerProfile(configuration, id, { provider: 'openai' })
    for (const request of [saveProfile(cookie, newId(), profile), check(cookie, profile), models(cookie, profile)]) {
      expect(await json(await request, 400)).toEqual({ error: 'ai_endpoint_mismatch' })
    }
    expect(modelProvider.calls).toEqual([])
    expect(await aiConfiguration(cookie)).toEqual(configuration)
    expect(await json(await check(cookie, providerProfile(configuration, id)))).toEqual({ ok: true })
  })

  it('rejects unexpected OpenAI-compatible and Google list shapes through the provider error path', async () => {
    const staff = await owner()
    for (const [provider, list, invalid] of [
      ['openai-compatible', 'data', { id: 42 }],
      ['google', 'models', { name: false }],
    ] as const) {
      const endpoint = hostedAiProviders[provider].baseURL ?? providerEndpoint
      const { id, configuration } = await addCredential(staff.cookie, { endpoint })
      let body: unknown
      network.use(http.get(`${endpoint}/models`, () => Response.json(body)))
      const profile = providerProfile(configuration, id, { provider })
      for (const payload of [{}, null, { [list]: [invalid] }, { [list]: {} }]) {
        body = payload
        expect(await json(await models(staff.cookie, profile), 502)).toEqual({ error: 'ai_provider_failed' })
      }
      body = { [list]: [] }
      expect(await json(await models(staff.cookie, profile))).toEqual({ models: [] })
    }
  })

  it('treat a provider redirect or a rejected key as a failure and save nothing', async () => {
    const staff = await owner()
    const { id: redirecting } = await addCredential(staff.cookie, { apiKey: redirectingApiKey })
    const { id: invalid, configuration: before } = await addCredential(staff.cookie, { apiKey: 'invalid-key' })
    const profile = (credentialId: string) => providerProfile(before, credentialId)
    expect((await models(staff.cookie, profile(redirecting))).status).toBe(502)
    expect(modelProvider.redirected).toBe(false)
    expect(await json(await check(staff.cookie, profile(redirecting)), 502)).toEqual({ error: 'ai_provider_failed' })
    expect(modelProvider.redirected).toBe(false)
    expect(await json(await models(staff.cookie, profile(invalid)), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await json(await saveProfile(staff.cookie, newId(), profile(invalid)), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await aiConfiguration(staff.cookie)).toEqual(before)
  })

  it('answer settings the provider refuses as settings to change, as when pi does not list the model', async () => {
    const staff = await owner()
    const { id, configuration } = await addCredential(staff.cookie)
    modelProvider.script(() => Response.json({ error: { message: 'Unsupported parameter: top_p' } }, { status: 400 }))
    expect(await json(await check(staff.cookie, providerProfile(configuration, id)), 400)).toEqual({ error: 'ai_provider_settings' })
    expect(await json(await saveProfile(staff.cookie, newId(), providerProfile(configuration, id)), 400)).toEqual({ error: 'ai_provider_settings' })
    expect(await aiConfiguration(staff.cookie)).toEqual(configuration)
  })
})

describe('AI profiles', () => {
  it('run every AI feature with the profile settings and its key', async () => {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const questions = mixedQuestions()
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('alice', { permissions: practising })
    expect(defaultProfile(configuration)).toMatchObject({ credentialId: profile.credentialId, model: 'test-model' })
    expect(configuration.profiles.find((row: { id: string }) => row.id === profile.profileId).endpoint).toBe(providerEndpoint)
    const { profileId: _id, ...body } = profile
    expect((await saveProfile(staff.cookie, profile.profileId, body)).status).toBe(409)
    const retained = { ...defaultProfile(configuration), makeDefault: true, revision: configuration.revision }
    expect(await json(await models(staff.cookie, retained))).toEqual({ models: ['test-model'] })

    modelProvider.calls = []
    expect((await json(await generate(staff.cookie))).questions).toHaveLength(1)
    expect((await turnReply(explain(staff.cookie))).explanation).toBe(defaultExplanation)
    const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, questions)
    const graded = await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, response: written(acceptedShortAnswer) }))
    expect(graded.attempt.currentQuestion.feedback.aiFeedback).toBe(defaultFeedback)
    expect(modelProvider.calls).toHaveLength(3)
    for (const { key, body } of modelProvider.calls) {
      expect(key).toBe(`Bearer ${staffApiKey}`)
      expect(body).toMatchObject({ model: 'test-model', top_p: 0.9 })
      expect(body).not.toHaveProperty('temperature')
    }
    // The profile's token cap lowers each task's own budget but never raises it.
    const tutorCall = modelProvider.calls.find(entry => systemPrompt(entry.body!).startsWith('You tutor'))!.body!
    expect(tutorCall.max_tokens).toBe(tutorLimits.replyTokens)
    expect(modelProvider.calls.every(entry => (entry.body!.max_tokens as number) <= 32000)).toBe(true)
    const capped = await json(await saveProfile(staff.cookie, profile.profileId, { ...retained, maxTokens: 600 }))
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat().body.max_tokens).toBe(600)
    expect(defaultProfile(capped).maxTokens).toBe(600)
  })

  it('report structured output cut off at the token limit as a provider failure', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const learner = await signedIn('alice', { permissions: ['generate.run', 'practice.view', 'practice.submit'] })
    modelProvider.script(request => request.tools?.some(tool => tool.function.name === 'submit_result') ? { tool_calls: [{ ...toolCall('result', 'submit_result'), function: { name: 'submit_result', arguments: '{"questions": [{"type": "single' } }], finish_reason: 'length' } : undefined)
    expect(await json(await generate(learner.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
    // A cut-off completion still counts the tokens the provider reports toward the daily allowance.
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first<number>('tokens')
    expect(await used()).toBe(requestTokens)
    const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const grading = await command(learner.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, response: written(acceptedShortAnswer) })
    expect(await json(grading, 502)).toEqual({ error: 'ai_completion_failed' })
    expect(await used()).toBe(2 * requestTokens)
    modelProvider.script(request => request.tools?.some(tool => tool.function.name === 'submit_result') ? { tool_calls: [toolCall('result', 'submit_result', { questions: 'invalid' })] } : undefined)
    expect(await json(await generate(learner.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
  })

  it('keeps a completion within the allowance left, and reports output cut off there as the daily limit', async () => {
    const staff = await owner()
    const { configuration } = await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: ['generate.run'] })
    await spendAllowance(learner.id, configuration.dailyTokens - 100)
    expect(await json(await generate(learner.cookie))).toMatchObject({ questions: expect.any(Array) })
    expect(modelProvider.lastChat().body.max_tokens).toBe(100)
    modelProvider.script(() => ({ tool_calls: [toolCall('result', 'submit_result', { questions: [] })], finish_reason: 'length' }))
    expect(await json(await generate(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.lastChat().body.max_tokens).toBe(80)
  })

  it('requires the result tool and rejects invalid grading and generation arguments', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const learner = await signedIn('alice', { permissions: ['generate.run', 'practice.view', 'practice.submit'] })
    const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    modelProvider.script(request => {
      expect(request.tool_choice).toEqual({ type: 'function', function: { name: 'submit_result' } })
      return systemPrompt(request).startsWith('You are a strict')
        ? { tool_calls: [toolCall('verdict', 'submit_result', { correct: 'yes', feedback: 'Wrong type.' })] }
        : { tool_calls: [toolCall('questions', 'submit_result', { questions: [
          { type: 'single_choice', stem: 'Cannot be kept', options: ['A', 'B'], answer: 'F', analysis: '' },
        ] })] }
    })
    const grade = () => command(learner.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, response: written(acceptedShortAnswer) })
    expect(await json(await generate(learner.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
    expect(await json(await grade(), 502)).toEqual({ error: 'ai_completion_failed' })
    modelProvider.script(() => ({ content: '{"correct":true,"feedback":"Missing the tool."}' }))
    expect(await json(await grade(), 502)).toEqual({ error: 'ai_completion_failed' })
  })

  it('report a provider failure without changing the configuration', async () => {
    const staff = await owner()
    await signedIn('alice')
    const { configuration } = await useModelProvider(staff.cookie)
    modelProvider.script(() => new Response(null, { status: 503 }))
    expect(await json(await explain(staff.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
    expect((await aiConfiguration(staff.cookie)).revision).toBe(configuration.revision)
  })

  it('keep named profiles on their own keys, switch the default and audit every save without a key', async () => {
    const staff = await owner()
    const { profile: primary, configuration: first } = await useModelProvider(staff.cookie)
    const retained = { ...defaultProfile(first), makeDefault: true, revision: first.revision }
    expect(await json(await saveProfile(staff.cookie, newId(), { ...retained, name: primary.name.toUpperCase() }), 400)).toEqual({ error: 'ai_profile_name_taken' })
    const { id: backupKey, configuration: withBackupKey } = await addCredential(staff.cookie, { apiKey: replacementApiKey })
    const backupId = newId()
    const backupBody = { ...retained, name: unique('Backup profile'), model: 'backup-model', makeDefault: false, credentialId: backupKey, revision: withBackupKey.revision }
    const second = await json(await saveProfile(staff.cookie, backupId, backupBody))
    expect(second).toMatchObject({ revision: withBackupKey.revision + 1, defaultProfileId: primary.profileId })
    const backup = second.profiles.find((profile: { id: string }) => profile.id === backupId)
    expect(backup).toMatchObject({ assigned: false, credentialId: backupKey, endpoint: providerEndpoint })

    const concurrent = await Promise.all([1, 2].map(() => saveProfile(staff.cookie, backupId, { ...backupBody, makeDefault: true, revision: second.revision })))
    expect(concurrent.map(response => response.status).sort()).toEqual([200, 409])
    const switched = await aiConfiguration(staff.cookie)
    expect(defaultProfile(switched).model).toBe('backup-model')
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${replacementApiKey}`, body: { model: 'backup-model' } })

    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.configuration_updated')
    // Profile saves record where and what the profile runs, never a key.
    expect(audited.map(event => event.detail)).toEqual([
      { provider: 'openai-compatible', endpoint: providerEndpoint, model: 'backup-model', credentialId: backupKey, makeDefault: true },
      { provider: 'openai-compatible', endpoint: providerEndpoint, model: 'backup-model', credentialId: backupKey, makeDefault: false },
      { provider: 'openai-compatible', endpoint: providerEndpoint, model: 'test-model', credentialId: primary.credentialId, makeDefault: true },
    ])
    expect(JSON.stringify(await auditEvents(staff.cookie))).not.toMatch(new RegExp(`${staffApiKey}|${replacementApiKey}`))
  })

  it('are deleted only while they are neither the site default nor assigned to a group', async () => {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const spareId = newId()
    const spare = await json(await saveProfile(staff.cookie, spareId, { ...defaultProfile(configuration), name: unique('Spare'), makeDefault: false, revision: configuration.revision }))
    expect(await json(await removeProfile(staff.cookie, profile.profileId), 409)).toEqual({ error: 'ai_profile_in_use' })
    const lab = await group(unique('Spare group'))
    const assign = async (profileId: string | null) => manage(staff.cookie, `/ai/groups/${lab}`, 'PUT',
      { profileId, priority: profileId && 1, dailyTokens: profileId && 1000, revision: (await aiConfiguration(staff.cookie)).revision })
    await json(await assign(spareId))
    expect(await json(await removeProfile(staff.cookie, spareId), 409)).toEqual({ error: 'ai_profile_in_use' })
    await json(await assign(null))
    // Removing an assignment the group no longer has finds nothing to remove.
    expect(await json(await assign(null), 404)).toEqual({ error: 'not_found' })
    expect((await removeProfile(staff.cookie, spareId, spare.revision)).status).toBe(409)
    const after = await json(await removeProfile(staff.cookie, spareId))
    expect(after.profiles.map((row: { id: string }) => row.id)).not.toContain(spareId)
    expect(await json(await removeProfile(staff.cookie, spareId), 404)).toEqual({ error: 'not_found' })
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.profile_deleted')
    expect(audited.map(event => event.detail)).toEqual([{ name: spare.profiles.find((row: { id: string }) => row.id === spareId).name }])
  })
})

describe('group AI assignments', () => {
  const learnerPermissions = ['generate.run', 'search.view', 'search.explain', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain']

  async function routingFixture() {
    const staff = await owner()
    const { profile: primary, configuration } = await useModelProvider(staff.cookie)
    const questions = mixedQuestions()
    const practice = await publishedPractice(staff.cookie, questions)
    const { id: backupKey, configuration: withBackupKey } = await addCredential(staff.cookie, { apiKey: replacementApiKey })
    const backupId = newId()
    await json(await saveProfile(staff.cookie, backupId, {
      ...defaultProfile(configuration), name: unique('Backup profile'), model: 'backup-model', makeDefault: false, credentialId: backupKey, revision: withBackupKey.revision,
    }))
    const [core, evaluator, outsider] = [await signedIn('ai-core-group'), await signedIn('ai-evaluation-group'), await signedIn('ai-unassigned')]
    const coreGroup = await group(unique('Core model group'), learnerPermissions, [core.id])
    const evaluationGroup = await group(unique('Evaluation model group'), learnerPermissions, [evaluator.id])
    const assign = async (actor: TestAccount, groupId: string, profileId: string | null, priority: number | null, dailyTokens: number | null = priority && aiUsageLimits.defaultDailyTokens) =>
      manage(actor.cookie, `/ai/groups/${groupId}`, 'PUT', { profileId, priority, dailyTokens, revision: (await aiConfiguration(staff.cookie)).revision })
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
    const assigned = await json(await assign(assigner, coreGroup, primary.profileId, 10, 5000))
    expect(assigned.groups[0]).toMatchObject({ profileId: primary.profileId, priority: 10, dailyTokens: 5000 })
    expect(assigned.profiles.find((profile: { id: string }) => profile.id === primary.profileId).assigned).toBe(true)
    // Overlapping groups may share a priority; the lower group id then decides.
    await json(await assign(staff, evaluationGroup, backupId, 10))
    expect((await assign(staff, evaluationGroup, backupId, 10, null)).status).toBe(400)
    expect((await assign(staff, evaluationGroup, backupId, 10, -1)).status).toBe(400)
    const stale = { profileId: backupId, priority: 20, dailyTokens: 1000, revision: (await aiConfiguration(staff.cookie)).revision - 1 }
    expect((await manage(staff.cookie, `/ai/groups/${evaluationGroup}`, 'PUT', stale)).status).toBe(409)
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.group_assignment_updated')
    expect(audited.map(event => event.detail)).toEqual([
      { profileId: backupId, priority: 10, dailyTokens: aiUsageLimits.defaultDailyTokens },
      { profileId: primary.profileId, priority: 10, dailyTokens: 5000 },
    ])
  })

  it('route each learner to the profile of their group with the lowest priority, ties going to the lower group id', async () => {
    const { staff, questions, practice, primary, backupId, core, evaluator, outsider, coreGroup, evaluationGroup, assign } = await routingFixture()
    await json(await assign(staff, coreGroup, primary.profileId, 10))
    await json(await assign(staff, evaluationGroup, backupId, 20))

    await expectRoute(core.cookie, 'test-model', staffApiKey, generate)
    await expectRoute(core.cookie, 'test-model', staffApiKey)
    await expectRoute(evaluator.cookie, 'backup-model', replacementApiKey)
    await expectRoute(staff.cookie, 'test-model', staffApiKey)
    const { path } = await startAttempt(core.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(core.cookie, path, questions)
    await json(await command(core.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, response: written(acceptedShortAnswer) }))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${staffApiKey}`, body: { model: 'test-model' } })
    await json(await explainPractice(core.cookie, path, questions[4]!.id))
    expect(modelProvider.lastChat().body.model).toBe('test-model')

    const { after } = await turnReply(explain(evaluator.cookie))
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', coreGroup, evaluator.id)
    await expectRoute(evaluator.cookie, 'test-model', staffApiKey, cookie => explainSearch(cookie, { question: 'Why does that matter here?' }, after))
    // At an equal priority the group created first, whose id is lower, decides.
    await json(await assign(staff, evaluationGroup, backupId, 10))
    expect(coreGroup < evaluationGroup).toBe(true)
    await expectRoute(evaluator.cookie, 'test-model', staffApiKey)
    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', coreGroup, evaluator.id)

    await json(await assign(staff, coreGroup, null, null))
    await expectRoute(core.cookie, 'test-model', staffApiKey)
    expect((await explain(outsider.cookie)).status).toBe(403)
  })
})

describe('daily allowances', () => {
  /** The account's allowance as Users shows it to `cookie`. */
  const directoryAllowance = async (cookie: string, id: string) =>
    (await json(await manage(cookie, `/accounts?q=${id}`))).accounts.find((row: { id: string }) => row.id === id).aiAllowance
  const setPersonal = (cookie: string, id: string, dailyTokens: number | null, expected: number | null) =>
    manage(cookie, `/ai/accounts/${id}`, 'PUT', { dailyTokens, expected })

  it('come from the account, else its group with the lowest priority, else the site default, with the model', async () => {
    const staff = await owner()
    restoreDailyTokens(staff.cookie)
    const { profile, configuration } = await useModelProvider(staff.cookie)
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens: 3000, revision: configuration.revision }))
    const learner = await signedIn(unique('allowance-learner'), { permissions: searching })
    const used = 4000
    await spendAllowance(learner.id, used)
    expect(await directoryAllowance(staff.cookie, learner.id)).toEqual({ personal: null, effective: 3000, source: 'site' })
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })

    // Two overlapping groups: the lower priority gives both the model and the allowance.
    const [first, second] = [await group(unique('Allowance first')), await group(unique('Allowance second'))]
    for (const groupId of [first, second]) await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', groupId, learner.id)
    const assign = async (groupId: string, priority: number, dailyTokens: number) => json(await manage(staff.cookie, `/ai/groups/${groupId}`, 'PUT',
      { profileId: profile.profileId, priority, dailyTokens, revision: (await aiConfiguration(staff.cookie)).revision }))
    await assign(first, 20, 2000)
    await assign(second, 5, used + 50_000)
    expect(await directoryAllowance(staff.cookie, learner.id)).toEqual({ personal: null, effective: used + 50_000, source: 'group' })
    await json(await explain(learner.cookie))
    await assign(second, 30, used + 50_000)
    expect(await directoryAllowance(staff.cookie, learner.id)).toMatchObject({ effective: 2000, source: 'group' })
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })

    // The account's own allowance comes first; removing it returns to the group's.
    const personal = await json(await setPersonal(staff.cookie, learner.id, 1_000_000, null))
    expect(personal).toEqual({ personal: 1_000_000, effective: 1_000_000, source: 'account' })
    await json(await explain(learner.cookie))
    expect((await setPersonal(staff.cookie, learner.id, 5000, null)).status).toBe(409)
    expect(await json(await setPersonal(staff.cookie, learner.id, null, 1_000_000))).toEqual({ personal: null, effective: 2000, source: 'group' })
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.account_allowance_updated')
    expect(audited.map(event => [event.targetId, event.detail])).toEqual([[learner.id, { dailyTokens: null }], [learner.id, { dailyTokens: 1_000_000 }]])
  })

  it('of 0 mean no tutor, whichever level sets it', async () => {
    const staff = await owner()
    restoreDailyTokens(staff.cookie)
    const { profile } = await useModelProvider(staff.cookie)
    const learner = await signedIn(unique('no-tutor-learner'), { permissions: searching })
    expect((await account(learner.cookie)).tutorModel).toEqual({ acceptsImages: false })
    await json(await setPersonal(staff.cookie, learner.id, 0, null))
    expect((await account(learner.cookie)).tutorModel).toBeNull()
    expect(await json(await explain(learner.cookie), 503)).toEqual({ error: 'ai_unavailable' })
    await json(await setPersonal(staff.cookie, learner.id, null, 0))

    const lab = await group(unique('No tutor group'), [], [learner.id])
    await json(await manage(staff.cookie, `/ai/groups/${lab}`, 'PUT', { profileId: profile.profileId, priority: 1, dailyTokens: 0, revision: (await aiConfiguration(staff.cookie)).revision }))
    expect((await account(learner.cookie)).tutorModel).toBeNull()
    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', lab, learner.id)

    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens: 0, revision: (await aiConfiguration(staff.cookie)).revision }))
    expect((await account(learner.cookie)).tutorModel).toBeNull()
    expect(await json(await explain(learner.cookie), 503)).toEqual({ error: 'ai_unavailable' })
  })

  it('of an account are set by AI configuration editors who can read the accounts, and shown to AI configuration readers', async () => {
    const staff = await owner()
    const learner = await signedIn(unique('allowance-target'))
    const editor = await aiManager(unique('allowance-editor'), ['ai.config.read', 'ai.config.write', 'accounts.read'])
    const blind = await aiManager(unique('allowance-blind'), ['ai.config.read', 'ai.config.write'])
    const directoryReader = await aiManager(unique('directory-reader'), ['accounts.read'])
    expect((await setPersonal(blind.cookie, learner.id, 5000, null)).status).toBe(403)
    expect((await setPersonal(directoryReader.cookie, learner.id, 5000, null)).status).toBe(403)
    expect((await setPersonal(editor.cookie, newId(), 5000, null)).status).toBe(404)
    expect((await setPersonal(editor.cookie, learner.id, aiUsageLimits.maxDailyTokens + 1, null)).status).toBe(400)
    expect(await json(await setPersonal(editor.cookie, learner.id, 5000, null))).toMatchObject({ personal: 5000, source: 'account' })
    expect(await directoryAllowance(directoryReader.cookie, learner.id)).toBeNull()
    expect(await directoryAllowance(staff.cookie, learner.id)).toMatchObject({ personal: 5000 })
  })
})

describe('key rotation', () => {
  async function rotationFixture() {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const sharedModel = 'shared-key-model'
    const before = await json(await saveProfile(staff.cookie, newId(), {
      ...defaultProfile(configuration), name: unique('Shared key profile'), model: sharedModel, makeDefault: false, revision: configuration.revision,
    }))
    const rotate = (cookie: string, id: string) => manage(cookie, `/ai/credentials/${id}`, 'PUT', { revision: before.revision, apiKey: replacementApiKey })
    return { staff, profile, before, sharedModel, credential: profile.credentialId, rotate }
  }

  it('is limited to AI configuration editors and stored keys', async () => {
    const { staff, rotate, credential } = await rotationFixture()
    const learner = await signedIn('alice')
    expect((await rotate(learner.cookie, credential)).status).toBe(403)
    expect((await rotate(staff.cookie, newId())).status).toBe(404)
  })

  it('treats a profile whose model pi no longer lists as unavailable, and refuses to rotate its key', async () => {
    const { staff, before, rotate } = await rotationFixture()
    const credential = await storeCredential(staffApiKey, hostedAiProviders.openai.baseURL)
    await sql("UPDATE hosted_ai_profiles SET provider = 'openai', model = 'retired-model', credential_id = ? WHERE id = ?", credential, before.defaultProfileId)
    expect((await aiConfiguration(staff.cookie)).available).toBe(false)
    expect(await json(await explain(staff.cookie), 503)).toEqual({ error: 'ai_unavailable' })
    expect(await json(await rotate(staff.cookie, credential), 400)).toEqual({ error: 'ai_provider_settings' })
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
    expect(rotated.profiles).toEqual(before.profiles)
    const updated = rotated.credentials.find((row: { id: string }) => row.id === credential)
    expect(updated.updatedAt).toBeGreaterThanOrEqual(updated.createdAt)
    expect(JSON.stringify(rotated)).not.toContain(replacementApiKey)
    expect(new Set(modelProvider.calls.map(entry => entry.body?.model))).toEqual(new Set([sharedModel, profile.model]))
    expect(modelProvider.calls.every(entry => entry.key === `Bearer ${replacementApiKey}`)).toBe(true)
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.credential_rotated')
    expect(audited.map(event => [event.targetId, event.detail])).toEqual([[credential, null]])
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat().key).toBe(`Bearer ${replacementApiKey}`)
  })
})

describe('daily AI budget', () => {
  it('charges a bounded estimate when a completed tutor call omits provider usage', async () => {
    const staff = await owner()
    const learner = await signedIn('alice', { permissions: searching })
    const { configuration } = await useModelProvider(staff.cookie)
    restoreDailyTokens(staff.cookie)
    const dailyTokens = 1000
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens, revision: configuration.revision }))
    const answer = 'A series circuit has one path. '.repeat(tutorLimits.replyTokens).trim()
    modelProvider.script(() => ({ content: answer, omitUsage: true }))
    await json(await explain(learner.cookie))
    const attempt = await env.DB.prepare(`SELECT json_extract(trace, '$.modelRounds[0].inputTokens') AS inputTokens,
        json_extract(trace, '$.modelRounds[0].outputTokens') AS outputTokens
      FROM tutor_runs WHERE user_id = ?`).bind(learner.id).first<{ inputTokens: number; outputTokens: number }>()
    expect(attempt!.inputTokens).toBeGreaterThan(Math.ceil(searchQuestion.question.length / aiUsageEstimate.charsPerToken))
    expect(attempt!.inputTokens).toBeLessThanOrEqual(aiUsageEstimate.maxInputTokens)
    expect(attempt!.outputTokens).toBe(dailyTokens)
    expect(await env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first('tokens'))
      .toBe(attempt!.inputTokens + attempt!.outputTokens)
    const calls = modelProvider.calls.length
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('is set by AI configuration editors and stops only the learner who used it up, until the next day', async () => {
    const staff = await owner()
    const reader = await signedIn('ai-reader', { role: 'manager', management: ['ai.config.read'] })
    const learner = await signedIn('alice', { permissions: searching })
    const initial = await aiConfiguration(staff.cookie)
    expect(initial.dailyTokens).toBe(aiUsageLimits.defaultDailyTokens)
    restoreDailyTokens(staff.cookie)
    const budget = (cookie: string, dailyTokens: unknown, revision = initial.revision) => manage(cookie, '/ai/usage', 'PUT', { dailyTokens, revision })
    expect((await budget(learner.cookie, 5000)).status).toBe(403)
    expect((await budget(reader.cookie, 5000)).status).toBe(403)
    for (const invalid of [-1, aiUsageLimits.maxDailyTokens + 1, 2500.5, '5000']) {
      expect((await budget(staff.cookie, invalid)).status).toBe(400)
    }
    expect(await json(await budget(staff.cookie, 5000))).toMatchObject({ dailyTokens: 5000, revision: initial.revision + 1 })
    expect((await budget(staff.cookie, 6000)).status).toBe(409)
    const audited = (await auditEvents(staff.cookie)).find(event => event.action === 'ai.daily_tokens_updated')
    expect(audited!.detail).toEqual({ dailyTokens: 5000 })

    const { configuration } = await useModelProvider(staff.cookie)
    expect(configuration.dailyTokens).toBe(5000)
    await json(await explain(learner.cookie))
    const usage = () => env.DB.prepare('SELECT day, tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).all<{ day: number; tokens: number }>()
    expect((await usage()).results.map(row => row.tokens)).toEqual([requestTokens])

    await sql('UPDATE ai_daily_usage SET tokens = 5000 WHERE user_id = ?', learner.id)
    const calls = modelProvider.calls.length
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
    const other = await signedIn('bob', { permissions: searching })
    await json(await explain(other.cookie))

    await sql('UPDATE ai_daily_usage SET day = day - 1 WHERE user_id = ?', learner.id)
    await json(await explain(learner.cookie))
    expect((await usage()).results.map(row => row.tokens)).toEqual([requestTokens])
  })
})

describe('the site system prompt', () => {
  it('is read with ai.config.read and saved with ai.config.write at the current revision, within its limit, audited', async () => {
    const staff = await owner()
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const learner = await signedIn('alice')
    clearSystemPrompt(staff.cookie)
    const initial = await aiConfiguration(staff.cookie)
    expect(initial.systemPrompt).toBe('')
    for (const cookie of [learner.cookie, reader.cookie]) expect((await saveSystemPrompt(cookie, 'Answer for adult apprentices.', initial.revision)).status).toBe(403)
    for (const invalid of ['x'.repeat(aiSystemPromptLimits.chars + 1), 5, null]) expect((await saveSystemPrompt(staff.cookie, invalid)).status).toBe(400)
    expect(await aiConfiguration(staff.cookie)).toEqual(initial)

    const saved = await json(await saveSystemPrompt(staff.cookie, '  Answer for adult apprentices.\n', initial.revision))
    expect(saved).toMatchObject({ systemPrompt: 'Answer for adult apprentices.', revision: initial.revision + 1 })
    expect(await json(await saveSystemPrompt(staff.cookie, 'A stale edit.', initial.revision), 409)).toEqual({ error: 'management_conflict' })
    expect((await aiConfiguration(reader.cookie)).systemPrompt).toBe('Answer for adult apprentices.')
    // The longest prompt saves in a body past the default limit: characters of three bytes, and control characters JSON
    // writes in six.
    const longest = `${'学'.repeat(aiSystemPromptLimits.chars - 1500)}${'\u0001'.repeat(1500)}`
    expect(new TextEncoder().encode(JSON.stringify({ systemPrompt: longest })).length).toBeGreaterThan(requestBodyLimits.default)
    expect((await json(await saveSystemPrompt(staff.cookie, longest, saved.revision))).systemPrompt).toBe(longest)
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.system_prompt_updated')
    expect(audited.slice(0, 2).map(event => event.detail)).toEqual([{ chars: aiSystemPromptLimits.chars }, { chars: 'Answer for adult apprentices.'.length }])
  })

  it('leads the instructions of every text-model request, a trial takes a draft in its place, and an empty one adds none', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    clearSystemPrompt(staff.cookie)
    const questions = mixedQuestions()
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('alice', { permissions: practising })
    const site = 'Learners are adult apprentices. Follow the college conduct policy.'
    await json(await saveSystemPrompt(staff.cookie, site))
    const systems = () => modelProvider.calls.flatMap(entry => entry.body ? [systemPrompt(entry.body)] : [])

    modelProvider.calls = []
    expect((await json(await generate(staff.cookie))).questions).toHaveLength(1)
    expect((await turnReply(explain(staff.cookie))).explanation).toBe(defaultExplanation)
    const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, questions)
    const graded = await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, response: written(acceptedShortAnswer) }))
    expect(graded.attempt.currentQuestion.feedback.aiFeedback).toBe(defaultFeedback)
    expect(systems().every(system => ledBy(system, site))).toBe(true)
    // Each task's own instructions follow the site's system prompt: generation, the tutor and grading, in that order.
    expect(systems().map(system => system.slice(systemInstructions(site, '').length).split('\n')[0])).toEqual([
      expect.stringMatching(/^Task: generate exam questions/), expect.stringMatching(/^You tutor one learner/),
      expect.stringMatching(/^Task: decide whether a student/),
    ])

    // A connection test checks the key and model alone.
    const { profileId: _id, ...settings } = (await useModelProvider(staff.cookie)).profile
    expect(await json(await check(staff.cookie, { ...settings, revision: (await aiConfiguration(staff.cookie)).revision }))).toEqual({ ok: true })
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/^This is a connection test\./)

    const trial = (systemPrompt: string) => call(`${api}/tutor/trials`, { cookie: staff.cookie, method: 'POST', body: { systemPrompt, question: 'Why?', locale: 'en' } })
    const draft = 'Answer in one sentence for first-year learners.'
    expect((await json(await trial(draft))).explanation).toBe(defaultExplanation)
    const tried = systemPrompt(modelProvider.lastChat().body)
    expect(ledBy(tried, draft) && !tried.includes(site)).toBe(true)
    await json(await trial(''))
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/^You tutor one learner/)
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    expect((await call(`${api}/tutor/trials`, { cookie: reader.cookie, method: 'POST', body: { systemPrompt: draft, question: 'Why?', locale: 'en' } })).status).toBe(403)
    expect((await aiConfiguration(staff.cookie)).systemPrompt).toBe(site)

    await json(await saveSystemPrompt(staff.cookie, ''))
    modelProvider.calls = []
    await json(await generate(staff.cookie))
    await turnReply(explain(staff.cookie))
    expect(systems().map(system => system.includes('<site_instructions>'))).toEqual([false, false])
    expect(systems()[1]).toMatch(/^You tutor one learner/)
  })
})
