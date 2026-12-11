import { env } from 'cloudflare:workers'
import { describe, expect, it, onTestFinished } from 'vitest'
import { aiConfiguration, defaultProfile, providerProfile, saveProfile, useModelProvider } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { aiUsageEstimate, aiUsageLimits, newId, tutorLimits } from '@testready/shared'
import { systemPrompt, toolCall } from './helpers/completion'
import {
  accessRevision, auditEvents, command, generation, group, mixedQuestions, owner, publishedPractice, reachShortAnswer, signedIn, sql, startAttempt, unique,
  type TestAccount,
} from './helpers/fixtures'
import {
  acceptedShortAnswer, deploymentKeys, modelProvider, otherProviderEndpoint, providerEndpoint, redirectingApiKey, replacementApiKey, staffApiKey,
} from './helpers/model-provider'

/** Lists models with the connection fields of `body`, as the editor does. */
const models = (cookie: string, { provider, endpoint, revision, credentialId, newCredential }: Record<string, unknown>) =>
  manage(cookie, '/ai/models', 'POST', { provider, endpoint, revision, credentialId, newCredential })
const check = (cookie: string, body: object) => manage(cookie, '/ai/test', 'POST', body)
const tutorQuestion = { query: 'series circuit', locale: 'en' }
const explain = (cookie: string, body: object = tutorQuestion) => call(`${api}/tools/explain`, { cookie, method: 'POST', body })
const generate = (cookie: string) => call(`${api}/tools/generate`, { cookie, method: 'POST', body: generation })
const aiManager = (subject: string, management: string[]) => signedIn(subject, { role: 'manager', management })
/** Puts the site's daily tokens back to the seeded default once the current test finishes, for tests that change them. */
const restoreDailyTokens = (cookie: string) => onTestFinished(async () => {
  const { revision } = await aiConfiguration(cookie)
  await json(await manage(cookie, '/ai/usage', 'PUT', { dailyTokens: aiUsageLimits.defaultDailyTokens, revision }))
})

describe('deployment AI configuration', () => {
  it('starts unavailable and lists deployment credentials without their secrets', async () => {
    const staff = await owner()
    // A site starts without a default profile; other tests in the file may have chosen one, so this test clears it and puts it back.
    const chosen = await env.DB.prepare('SELECT active_profile FROM hosted_ai_settings WHERE id = 1').first<string | null>('active_profile')
    await sql('UPDATE hosted_ai_settings SET active_profile = NULL WHERE id = 1')
    onTestFinished(() => sql('UPDATE hosted_ai_settings SET active_profile = ? WHERE id = 1', chosen).then(() => undefined))
    const deployed = await aiConfiguration(staff.cookie)
    expect(deployed).toMatchObject({ defaultProfileId: null, available: false })
    expect(await json(await explain(staff.cookie), 503)).toEqual({ error: 'ai_unavailable' })
    const deployment = deployed.credentials.filter((credential: { source: string }) => credential.source === 'deployment')
    expect(deployment.map(({ endpoint, name, source }: Record<string, string>) => ({ endpoint, name, source }))).toEqual([
      { endpoint: providerEndpoint, name: 'Primary', source: 'deployment' },
      { endpoint: providerEndpoint, name: 'Evaluation', source: 'deployment' },
    ])
    for (const secret of Object.values(deploymentKeys())) expect(JSON.stringify(deployed)).not.toContain(secret)

    expect(await json(await check(staff.cookie, providerProfile(deployed)))).toEqual({ ok: true })
    expect(modelProvider.lastChat().body).toMatchObject({ top_p: 0.9, tool_choice: { type: 'function', function: { name: 'submit_result' } } })
  })

  it('is read with ai.config.read and changed only with ai.config.write', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    const reader = await aiManager('ai-reader', ['ai.config.read'])
    const unrelated = await aiManager('content-editor', ['content.read'])
    const profile = providerProfile(await aiConfiguration(staff.cookie))
    for (const cookie of [learner.cookie, unrelated.cookie]) {
      expect((await manage(cookie, '/ai')).status).toBe(403)
    }
    expect((await manage(reader.cookie, '/ai')).status).toBe(200)
    expect((await manage(reader.cookie, '/workspace')).status).toBe(403)
    for (const response of [await saveProfile(reader.cookie, profile), await models(reader.cookie, profile), await check(reader.cookie, profile)]) {
      expect(response.status).toBe(403)
    }
    expect(modelProvider.calls).toEqual([])

    const permissions = (permissions: string[]) => manage(staff.cookie, `/accounts/${reader.id}/permissions`, 'PUT', { permissions, revision: 0 })
    expect((await permissions(['ai.config.write'])).status).toBe(400)
    const lab = await group(unique('AI lab'))
    expect((await manage(staff.cookie, `/accounts/${reader.id}/group-delegations/${lab}`, 'PUT', { permissions: ['ai.config.read'], revision: 0 })).status).toBe(400)
    await expect(sql("INSERT INTO management_grants (user_id, group_id, permission) VALUES (?, ?, 'ai.config.read')", reader.id, lab)).rejects.toThrow()
    await expectStatus(permissions(['ai.config.read', 'ai.config.write']), 200)
    expect((await saveProfile(reader.cookie, profile)).status).toBe(200)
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
    const before = await aiConfiguration(staff.cookie)
    const profile = providerProfile(before)
    expect((await models(staff.cookie, { ...profile, newCredential: { name: 'Redirect', apiKey: redirectingApiKey } })).status).toBe(502)
    expect(modelProvider.redirected).toBe(false)
    expect(await json(await check(staff.cookie, { ...profile, newCredential: { name: 'Redirect', apiKey: redirectingApiKey } }), 502))
      .toEqual({ error: 'ai_provider_failed' })
    expect(modelProvider.redirected).toBe(false)
    const invalid = { ...profile, newCredential: { name: 'Invalid', apiKey: 'invalid-key' } }
    expect(await json(await models(staff.cookie, invalid), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await json(await saveProfile(staff.cookie, invalid), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await aiConfiguration(staff.cookie)).toEqual(before)
  })
})

describe('AI profiles', () => {
  it('store a new credential encrypted and run every AI feature with the profile settings', async () => {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const questions = await mixedQuestions(staff.cookie)
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit'] })
    expect(configuration.revision).toBe(profile.revision + 1)
    const stored = configuration.credentials.find((credential: { id: string }) => credential.id === defaultProfile(configuration).credentialId)
    expect(stored).toMatchObject({ endpoint: providerEndpoint, name: profile.newCredential.name, source: 'stored' })
    expect(JSON.stringify(configuration)).not.toContain(staffApiKey)
    const encrypted = await env.DB.prepare('SELECT encrypted_keys FROM hosted_ai_endpoint_keys WHERE endpoint = ?').bind(providerEndpoint).first<string>('encrypted_keys')
    expect(encrypted).toBeTruthy()
    expect(encrypted).not.toContain(staffApiKey)
    expect((await saveProfile(staff.cookie, profile)).status).toBe(409)
    const retained = { ...defaultProfile(configuration), profileId: profile.profileId, name: profile.name, makeDefault: true, revision: configuration.revision }
    expect((await saveProfile(staff.cookie, { ...retained, endpoint: otherProviderEndpoint })).status).toBe(400)
    expect(await json(await models(staff.cookie, retained))).toEqual({ models: ['test-model'] })

    modelProvider.calls = []
    expect((await json(await generate(staff.cookie))).questions[0].analysis).toBe('Generated by the configured provider.')
    expect((await json(await explain(staff.cookie))).explanation).toBe('Explanation from the configured provider.')
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, questions)
    const graded = await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: questions[4]!.id, option: acceptedShortAnswer }))
    expect(graded.attempt.currentQuestion.feedback.aiFeedback).toBe('Graded by the configured provider.')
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
    const capped = await json(await saveProfile(staff.cookie, { ...retained, maxTokens: 600, revision: configuration.revision }))
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat().body.max_tokens).toBe(600)
    expect(defaultProfile(capped).maxTokens).toBe(600)
  })

  it('report structured output cut off at the token limit as a provider failure', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const learner = await signedIn('alice', { permissions: ['generate.run', 'practice.view', 'practice.submit'] })
    modelProvider.script(request => request.tools?.some(tool => tool.function.name === 'submit_result') ? { tool_calls: [{ ...toolCall('result', 'submit_result'), function: { name: 'submit_result', arguments: '{"questions": [{"type": "single' } }], finish_reason: 'length' } : undefined)
    expect(await json(await generate(learner.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
    // A cut-off completion still counts the 20 tokens the provider double reports toward the daily allowance.
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first<number>('tokens')
    expect(await used()).toBe(20)
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const grading = await command(learner.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, option: acceptedShortAnswer })
    expect(await json(grading, 502)).toEqual({ error: 'ai_completion_failed' })
    expect(await used()).toBe(40)
    modelProvider.script(request => request.tools?.some(tool => tool.function.name === 'submit_result') ? { tool_calls: [toolCall('result', 'submit_result', { questions: 'invalid' })] } : undefined)
    expect(await json(await generate(learner.cookie), 502)).toEqual({ error: 'ai_completion_failed' })
  })

  it('keeps a completion within the allowance left, and reports output cut off there as the daily limit', async () => {
    const staff = await owner()
    const { configuration } = await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: ['generate.run'] })
    const { usageDay } = await import('../src/ai/learner-model')
    await sql('INSERT INTO ai_daily_usage (user_id, day, tokens) VALUES (?, ?, ?)', learner.id, usageDay(), configuration.dailyTokens - 100)
    expect(await json(await generate(learner.cookie))).toMatchObject({ questions: expect.any(Array) })
    expect(modelProvider.lastChat().body.max_tokens).toBe(100)
    modelProvider.script(() => ({ tool_calls: [toolCall('result', 'submit_result', { questions: [] })], finish_reason: 'length' }))
    expect(await json(await generate(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.lastChat().body.max_tokens).toBe(80)
  })

  it('requires the result tool and rejects invalid grading and generation arguments', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const learner = await signedIn('alice', { permissions: ['generate.run', 'practice.view', 'practice.submit'] })
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    modelProvider.script(request => {
      expect(request.tool_choice).toEqual({ type: 'function', function: { name: 'submit_result' } })
      return systemPrompt(request).startsWith('You are a strict')
        ? { tool_calls: [toolCall('verdict', 'submit_result', { correct: 'yes', feedback: 'Wrong type.' })] }
        : { tool_calls: [toolCall('questions', 'submit_result', { questions: [
          { type: 'single_choice', stem: 'Cannot be kept', options: ['A', 'B'], answer: 'F', analysis: '' },
        ] })] }
    })
    const grade = () => command(learner.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, option: acceptedShortAnswer })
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

  it('keep named profiles, switch the default and select a deployment credential', async () => {
    const staff = await owner()
    const deployed = await aiConfiguration(staff.cookie)
    const { profile: primary, configuration: first } = await useModelProvider(staff.cookie)
    const retained = { ...defaultProfile(first), profileId: primary.profileId, name: primary.name, makeDefault: true, revision: first.revision }
    expect(await json(await saveProfile(staff.cookie, { ...retained, credentialId: null, newCredential: { name: primary.newCredential.name, apiKey: replacementApiKey } }), 400))
      .toEqual({ error: 'ai_credential_name_taken' })
    const backupId = newId()
    const backupKey = unique('Backup key')
    const second = await json(await saveProfile(staff.cookie, {
      ...retained, profileId: backupId, name: unique('Backup profile'), model: 'backup-model', makeDefault: false,
      credentialId: null, newCredential: { name: backupKey, apiKey: replacementApiKey },
    }))
    expect(second).toMatchObject({ revision: first.revision + 1, defaultProfileId: primary.profileId })
    const backup = second.profiles.find((profile: { id: string }) => profile.id === backupId)
    expect(backup.assigned).toBe(false)
    expect(second.credentials.find((credential: { id: string }) => credential.id === backup.credentialId).name).toBe(backupKey)
    const { id: _backupId, assigned: _assigned, ...backupSettings } = backup

    const deployment = providerProfile(second, { name: unique('Deployment profile'), model: 'deployment-model', newCredential: undefined, credentialId: deployed.credentials[0].id })
    const concurrent = await Promise.all([saveProfile(staff.cookie, deployment), saveProfile(staff.cookie, deployment)])
    expect(concurrent.map(response => response.status).sort()).toEqual([200, 409])
    const switched = await aiConfiguration(staff.cookie)
    expect(defaultProfile(switched).model).toBe('deployment-model')
    expect(switched.profiles.find((profile: { id: string }) => profile.id === backupId)).toEqual(backup)

    await json(await saveProfile(staff.cookie, { ...backupSettings, profileId: backupId, makeDefault: true, revision: second.revision + 1 }))
    expect(modelProvider.calls.at(-1)!.key).toBe(`Bearer ${replacementApiKey}`)
    const evaluation = deployed.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    expect(defaultProfile(await json(await saveProfile(staff.cookie, { ...backupSettings, profileId: backupId, makeDefault: true, revision: second.revision + 2, credentialId: evaluation }))).credentialId).toBe(evaluation)
    await json(await explain(staff.cookie))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${deploymentKeys().Evaluation}`, body: { model: 'backup-model' } })
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.configuration_updated')
    const details = audited.map(event => event.detail as Record<string, unknown>)
    expect(details.map(detail => detail.provider)).toEqual(['openai-compatible', 'openai-compatible', 'openai-compatible', 'openai-compatible', 'openai-compatible'])
    // Profile saves record where and what the profile runs, never a key.
    expect(details[0]).toEqual({ provider: 'openai-compatible', endpoint: providerEndpoint, model: 'backup-model', credentialId: evaluation, makeDefault: true })
    expect(details.at(-1)).toEqual({ provider: 'openai-compatible', endpoint: providerEndpoint, model: 'test-model', credentialId: expect.any(String), makeDefault: true })
    expect(JSON.stringify(audited)).not.toMatch(new RegExp(`${staffApiKey}|${replacementApiKey}|${deploymentKeys().Evaluation}`))
  })
})

describe('group AI assignments', () => {
  const learnerPermissions = ['generate.run', 'search.view', 'search.explain', 'practice.view', 'practice.submit', 'practice.explain']

  async function routingFixture() {
    const staff = await owner()
    const { profile: primary, configuration } = await useModelProvider(staff.cookie)
    const questions = await mixedQuestions(staff.cookie)
    const practice = await publishedPractice(staff.cookie, questions)
    const retained = { ...defaultProfile(configuration), profileId: primary.profileId, name: primary.name, revision: configuration.revision }
    const backupId = newId()
    const evaluation = configuration.credentials.find((credential: { name: string }) => credential.name === 'Evaluation').id
    await json(await saveProfile(staff.cookie, { ...retained, profileId: backupId, name: unique('Backup profile'), model: 'backup-model', makeDefault: false, credentialId: evaluation }))
    const [core, evaluator, outsider] = [await signedIn('ai-core-group'), await signedIn('ai-evaluation-group'), await signedIn('ai-unassigned')]
    const coreGroup = await group(unique('Core model group'), learnerPermissions, [core.id])
    const evaluationGroup = await group(unique('Evaluation model group'), learnerPermissions, [evaluator.id])
    // Priorities are unique across the site, so this test's start above every priority earlier tests assigned.
    const base = (await env.DB.prepare('SELECT COALESCE(MAX(priority), 0) AS top FROM hosted_ai_group_routes').first<number>('top'))!
    const assign = async (actor: TestAccount, groupId: string, profileId: string | null, priority: number | null) =>
      manage(actor.cookie, `/ai/groups/${groupId}`, 'PUT', { profileId, priority: priority === null ? null : base + priority, revision: (await aiConfiguration(staff.cookie)).revision })
    return { staff, questions, practice, primary, backupId, core, evaluator, outsider, coreGroup, evaluationGroup, assign, base }
  }

  const expectRoute = async (cookie: string, model: string, key: string, request = explain) => {
    await json(await request(cookie))
    expect(modelProvider.lastChat()).toMatchObject({ key: `Bearer ${key}`, body: { model } })
  }

  it('need ai.config.write and write access to the group', async () => {
    const { staff, primary, coreGroup, evaluationGroup, assign, outsider, backupId, base } = await routingFixture()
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
    const stale = { profileId: backupId, priority: base + 20, revision: (await aiConfiguration(staff.cookie)).revision - 1 }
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
    const { path } = await startAttempt(core.cookie, { slug: practice.resource, version: 1 })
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


})

describe('credential rotation', () => {
  async function rotationFixture() {
    const staff = await owner()
    const { profile, configuration } = await useModelProvider(staff.cookie)
    const sharedModel = 'shared-key-model'
    const retained = { ...defaultProfile(configuration), name: unique('Shared key profile'), model: sharedModel, profileId: newId(), makeDefault: false, revision: configuration.revision }
    const before = await json(await saveProfile(staff.cookie, retained))
    const rotate = (cookie: string, id: string) => manage(cookie, `/ai/credentials/${encodeURIComponent(id)}`, 'PUT', { revision: before.revision, apiKey: replacementApiKey })
    return { staff, profile, before, sharedModel, credential: defaultProfile(configuration).credentialId as string, rotate }
  }

  it('is limited to stored credentials and AI managers', async () => {
    const { staff, before, rotate, credential } = await rotationFixture()
    const learner = await signedIn('alice')
    expect((await rotate(learner.cookie, credential)).status).toBe(403)
    const deployment = before.credentials.find((option: { source: string }) => option.source === 'deployment').id
    expect((await rotate(staff.cookie, deployment)).status).toBe(404)
  })

  it('treats a profile whose model pi no longer lists as unavailable, and refuses to rotate its key', async () => {
    const { staff, before, rotate, credential } = await rotationFixture()
    await sql("UPDATE hosted_ai_profiles SET settings = json_set(settings, '$.provider', 'openai', '$.model', 'retired-model') WHERE id = ?", before.defaultProfileId)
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
    expect(rotated.credentials).toEqual(before.credentials)
    expect(rotated.profiles).toEqual(before.profiles)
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
    const learner = await signedIn('alice', { permissions: ['search.view', 'search.explain'] })
    const { configuration } = await useModelProvider(staff.cookie)
    restoreDailyTokens(staff.cookie)
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens: aiUsageLimits.minDailyTokens, revision: configuration.revision }))
    const answer = 'A series circuit has one path. '.repeat(tutorLimits.replyTokens).trim()
    modelProvider.script(() => ({ content: answer, omitUsage: true }))
    await json(await explain(learner.cookie))
    const attempt = await env.DB.prepare(`SELECT json_extract(trace, '$.modelRounds[0].inputTokens') AS inputTokens,
        json_extract(trace, '$.modelRounds[0].outputTokens') AS outputTokens
      FROM tutor_runs WHERE user_id = ?`).bind(learner.id).first<{ inputTokens: number; outputTokens: number }>()
    expect(attempt!.inputTokens).toBeGreaterThan(Math.ceil(tutorQuestion.query.length / aiUsageEstimate.charsPerToken))
    expect(attempt!.inputTokens).toBeLessThanOrEqual(aiUsageEstimate.maxInputTokens)
    expect(attempt!.outputTokens).toBe(aiUsageLimits.minDailyTokens)
    expect(await env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first('tokens'))
      .toBe(attempt!.inputTokens + attempt!.outputTokens)
    const calls = modelProvider.calls.length
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('is set by AI configuration editors and stops only the learner who used it up, until the next day', async () => {
    const staff = await owner()
    const reader = await signedIn('ai-reader', { role: 'manager', management: ['ai.config.read'] })
    const learner = await signedIn('alice', { permissions: ['search.view', 'search.explain'] })
    const initial = await aiConfiguration(staff.cookie)
    expect(initial.dailyTokens).toBe(aiUsageLimits.defaultDailyTokens)
    restoreDailyTokens(staff.cookie)
    const budget = (cookie: string, dailyTokens: unknown, revision = initial.revision) => manage(cookie, '/ai/usage', 'PUT', { dailyTokens, revision })
    expect((await budget(learner.cookie, 5000)).status).toBe(403)
    expect((await budget(reader.cookie, 5000)).status).toBe(403)
    for (const invalid of [aiUsageLimits.minDailyTokens - 1, aiUsageLimits.maxDailyTokens + 1, 2500.5, '5000']) {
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
    // The provider double reports 12 input and 8 output tokens per call.
    expect((await usage()).results.map(row => row.tokens)).toEqual([20])

    await sql('UPDATE ai_daily_usage SET tokens = 5000 WHERE user_id = ?', learner.id)
    const calls = modelProvider.calls.length
    expect(await json(await explain(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
    const other = await signedIn('bob', { permissions: ['search.view', 'search.explain'] })
    await json(await explain(other.cookie))

    await sql('UPDATE ai_daily_usage SET day = day - 1 WHERE user_id = ?', learner.id)
    await json(await explain(learner.cookie))
    expect((await usage()).results.map(row => row.tokens)).toEqual([20])
  })
})
