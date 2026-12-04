import { aiUsageLimits, normalizeAiEndpoint, type AiEndpointPolicy, type ExternalAiProvider, type HostedAiGroupRoute, type HostedAiGroupRouteInput, type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettings, type HostedAiSettingsView, type NewHostedAiCredential } from '@testready/shared'
import { groupStaffAccess, liveAccount, siteStaffAccess } from '../platform/access-sql'
import { hostedModel, listModels, textCompletion, type HostedModel, type TextCompletion } from './model'
import { digest } from '../platform/digest'
import type { Bindings } from '../platform/http'
import { HostedAiCredentials } from './credentials'

function defaultSettings(env: Bindings): HostedAiSettings {
  return {
    provider: 'workers-ai', model: env.AI_MODEL ?? '', endpoint: null, credentialId: null, maxTokens: null, temperature: null, topP: null,
    reasoningEffort: null, timeoutSeconds: 30, retries: 0,
  }
}

/** `AI_ALLOWED_ENDPOINTS`: `*` lets managers enter any public HTTPS endpoint; otherwise a comma-separated list of base URLs. */
function endpointPolicy(env: Bindings): AiEndpointPolicy {
  const entries = (env.AI_ALLOWED_ENDPOINTS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const endpoints = entries.flatMap(value => normalizeAiEndpoint(value) ?? [])
  return { any: entries.includes('*'), endpoints: [...new Set(endpoints)] }
}

function encryptionSecret(env: Bindings) {
  const secret = env.AI_CONFIG_ENCRYPTION_KEY
  return secret && /^[a-z0-9+/]{43}=$/i.test(secret) ? secret : null
}

type StoredProfile = { id: string; settings: string }
type EndpointKeys = { endpoint: string; encryptedKeys: string }
type SavedProfile = Omit<HostedAiProfile, 'assigned'>

export type AiConfigurationError = 'ai_endpoint_unavailable' | 'ai_api_key_required' | 'ai_credential_name_taken' | 'ai_unavailable'

export class HostedAiConfiguration {
  private readonly endpointPolicy: AiEndpointPolicy
  private readonly credentials: HostedAiCredentials
  private readonly workersAiAvailable: boolean

  private constructor(
    private readonly env: Bindings,
    readonly revision: number,
    readonly defaultProfileId: string | null,
    private readonly current: HostedAiSettings,
    private readonly profiles: SavedProfile[],
    keys: EndpointKeys[],
    /** The learner's profile, or null for the deployment's Workers AI default. */
    private readonly selectedProfileId: string | null = null,
    /** Tutor tokens each account may use per UTC day. */
    readonly dailyTokens: number = aiUsageLimits.defaultDailyTokens,
  ) {
    const secret = encryptionSecret(env)
    this.endpointPolicy = secret && env.LEARNING_AI_LIMIT ? endpointPolicy(env) : { any: false, endpoints: [] }
    this.credentials = new HostedAiCredentials(env.AI_PROVIDER_KEYS, secret, this.endpointPolicy, keys)
    this.workersAiAvailable = !!(env.AI && env.LEARNING_AI_LIMIT)
  }

  static async manage(env: Bindings) {
    const [site, profiles, keys] = await env.DB.batch<StoredProfile & EndpointKeys & { revision: number; activeId: string; dailyTokens: number | null }>([
      env.DB.prepare('SELECT revision, active_profile AS activeId, daily_tokens AS dailyTokens FROM hosted_ai_settings WHERE id = 1'),
      env.DB.prepare('SELECT id, settings FROM hosted_ai_profiles'),
      env.DB.prepare('SELECT endpoint, encrypted_keys AS encryptedKeys FROM hosted_ai_endpoint_keys'),
    ])
    const settings = site.results[0]
    const activeId = settings?.activeId
    const rows = profiles.results.map(({ id, settings }) => {
      const profile = JSON.parse(settings) as HostedAiSettings & { name: string }
      return { ...profile, id }
    })
    const active = rows.find(profile => profile.id === activeId)
    const { id: _id, name: _name, ...current } = active ?? { ...defaultSettings(env), id: '', name: '' }
    return new HostedAiConfiguration(env, settings?.revision ?? 0, active?.id ?? null, current,
      rows, keys.results, null, settings?.dailyTokens ?? aiUsageLimits.defaultDailyTokens)
  }

  static async forLearner(env: Bindings, userId: string) {
    const row = await env.DB.prepare(`
      SELECT p.id, p.settings, e.encrypted_keys AS encryptedKeys
      FROM hosted_ai_settings s JOIN hosted_ai_profiles p ON p.id = COALESCE((
        SELECT route.profile_id FROM group_members member
        JOIN hosted_ai_group_routes route ON route.group_id = member.group_id
        WHERE member.user_id = ? ORDER BY route.priority LIMIT 1
      ), s.active_profile)
      LEFT JOIN hosted_ai_endpoint_keys e ON e.endpoint = json_extract(p.settings, '$.endpoint')
      WHERE s.id = 1
    `).bind(userId).first<StoredProfile & { encryptedKeys: string | null }>()
    const settings = row ? JSON.parse(row.settings) as HostedAiSettings : defaultSettings(env)
    const keys = settings.endpoint && row?.encryptedKeys ? [{ endpoint: settings.endpoint, encryptedKeys: row.encryptedKeys }] : []
    return new HostedAiConfiguration(env, 0, null, settings, [], keys, row?.id ?? null)
  }

  get traceConfiguration() {
    const { model, provider, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries } = this.current
    return { profileId: this.selectedProfileId, model, provider, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries }
  }

  get activeModel() {
    const { model, provider, endpoint, credentialId } = this.current
    if (!model) return null
    if (provider === 'workers-ai') return this.workersAiAvailable ? model : null
    return endpoint && this.credentials.has(endpoint, credentialId) ? model : null
  }

  async view(actorId: string, session: string): Promise<HostedAiSettingsView> {
    const [connection, { results: groups }] = await Promise.all([
      this.connect(),
      this.env.DB.prepare(`
      SELECT g.id, g.name, route.profile_id AS profileId, route.priority,
        ${this.groupWriteAccess('g.id')} AS canAssign
      FROM learner_groups g LEFT JOIN hosted_ai_group_routes route ON route.group_id = g.id
      WHERE ${liveAccount('?1', `${siteStaffAccess('ai.config.read')} AND ${groupStaffAccess('groups.read', 'g.id')}`, '?2')}
      ORDER BY g.name, g.id
    `)
      .bind(actorId, await digest(session)).all<Omit<HostedAiGroupRoute, 'canAssign'> & { canAssign: number }>(),
    ])
    const assigned = new Set(groups.map(group => group.profileId))
    return {
      settings: this.current, revision: this.revision, available: !!connection.model,
      defaultProfileId: this.defaultProfileId,
      workersAiAvailable: this.workersAiAvailable, workersAiModel: this.env.AI_MODEL || null,
      endpointPolicy: this.endpointPolicy, credentials: this.credentials.options,
      profiles: this.profiles.map(profile => ({ ...profile, assigned: assigned.has(profile.id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      groups: groups.map(group => ({ ...group, canAssign: group.canAssign === 1 })),
      dailyTokens: this.dailyTokens,
    }
  }

  hasProfile(id: string) {
    return this.profiles.some(profile => profile.id === id)
  }

  nameInUse(id: string, name: string) {
    return this.profiles.some(profile => profile.id !== id && profile.name.toLowerCase() === name.toLowerCase())
  }

  async listModels(provider: ExternalAiProvider, endpoint: string, credentialId: string | null, newCredential?: NewHostedAiCredential) {
    const credential = await this.credentials.resolve(endpoint, credentialId, newCredential)
    return credential.error ? credential : { models: await listModels(provider, endpoint, credential.apiKey) } as const
  }

  async connect(settings = this.current, newCredential?: NewHostedAiCredential): Promise<
    { model: HostedModel; complete: TextCompletion; error?: never } | { model?: never; complete?: never; error: AiConfigurationError }
  > {
    if (!settings.model) return { error: 'ai_unavailable' }
    if (settings.provider === 'workers-ai') {
      const binding = this.env.AI
      if (!binding || !this.workersAiAvailable) return { error: 'ai_unavailable' }
      const model = hostedModel({ provider: 'workers-ai', binding }, settings)
      return { model, complete: textCompletion(model) }
    }
    const credential = await this.credentials.resolve(settings.endpoint!, settings.credentialId, newCredential)
    if (credential.error) return credential
    const model = hostedModel({ provider: settings.provider, endpoint: settings.endpoint!, apiKey: credential.apiKey }, settings)
    return { model, complete: textCompletion(model) }
  }

  async saveProfile(profile: Pick<HostedAiProfileInput, 'profileId' | 'name' | 'makeDefault' | 'newCredential'>,
    settings: HostedAiSettings, actorId: string, session: string) {
    const { profileId, name, makeDefault, newCredential } = profile
    const credential = settings.endpoint && newCredential ? await this.credentials.add(settings.endpoint, newCredential) : null
    if (credential) settings = { ...settings, credentialId: credential.id }
    const { DB } = this.env
    const token = await digest(session)
    const expected = 'COALESCE((SELECT revision FROM hosted_ai_settings WHERE id = 1), 0)'
    const [updated] = await DB.batch([
      DB.prepare(`
        INSERT INTO hosted_ai_profiles (id, settings)
        SELECT ?1, ?2
        WHERE ${expected} = ?3 AND ${liveAccount('?4', siteStaffAccess('ai.config.write'))}
        ON CONFLICT(id) DO UPDATE SET settings = excluded.settings
      `).bind(profileId, JSON.stringify({ ...settings, name }), this.revision, actorId, token),
      DB.prepare(`
        INSERT INTO hosted_ai_settings (id, revision, active_profile)
        SELECT 1, ?1 + 1, ?2 WHERE changes() = 1
        ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, active_profile = excluded.active_profile
      `).bind(this.revision, makeDefault ? profileId : this.defaultProfileId),
      DB.prepare(`
        INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'ai.configuration_updated', ?, ?, ? WHERE changes() = 1
      `).bind(actorId, profileId, JSON.stringify({
        provider: settings.provider, endpoint: settings.endpoint, model: settings.model, credentialId: settings.credentialId, makeDefault,
      }), Date.now()),
      ...(credential ? [DB.prepare(`
        INSERT INTO hosted_ai_endpoint_keys (endpoint, encrypted_keys)
        SELECT ?, ? WHERE changes() = 1
        ON CONFLICT(endpoint) DO UPDATE SET encrypted_keys = excluded.encrypted_keys
      `).bind(settings.endpoint, credential.encryptedKeys)] : []),
    ])
    return updated.meta.changes === 1
  }

  /** Sets the daily tutor token budget if `revision` is current and the session may edit AI configuration; audited. */
  async saveDailyTokens(dailyTokens: number, actorId: string, session: string) {
    const { DB } = this.env
    const [updated] = await DB.batch([
      DB.prepare(`
        INSERT INTO hosted_ai_settings (id, revision, active_profile, daily_tokens)
        SELECT 1, ?1 + 1, NULL, ?2
        WHERE COALESCE((SELECT revision FROM hosted_ai_settings WHERE id = 1), 0) = ?1
          AND ${liveAccount('?3', siteStaffAccess('ai.config.write'), '?4')}
        ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, daily_tokens = excluded.daily_tokens
      `).bind(this.revision, dailyTokens, actorId, await digest(session)),
      DB.prepare(`
        INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'ai.daily_tokens_updated', 'hosted_ai_settings', ?, ? WHERE changes() = 1
      `).bind(actorId, JSON.stringify({ dailyTokens }), Date.now()),
    ])
    return updated!.meta.changes === 1
  }

  async prepareCredentialRotation(id: string, apiKey: string) {
    const credential = await this.credentials.replace(id, apiKey)
    if (!credential) return null
    const profiles = this.profiles.filter(profile => profile.provider !== 'workers-ai' && profile.credentialId === id && profile.endpoint === credential.endpoint)
    if (!profiles.length) return null
    return { ...credential, completions: profiles.map(profile => textCompletion(hostedModel(
      { provider: profile.provider as ExternalAiProvider, endpoint: credential.endpoint, apiKey }, profile))) }
  }

  async rotateCredential(id: string, credential: { endpoint: string; encryptedKeys: string }, actorId: string, session: string) {
    const { DB } = this.env
    const [updated] = await DB.batch([
      DB.prepare(`UPDATE hosted_ai_settings SET revision = revision + 1 WHERE id = 1 AND revision = ?1
        AND ${liveAccount('?2', siteStaffAccess('ai.config.write'))}`)
        .bind(this.revision, actorId, await digest(session)),
      DB.prepare(`INSERT INTO hosted_ai_endpoint_keys (endpoint, encrypted_keys)
        SELECT ?, ? WHERE changes() = 1
        ON CONFLICT(endpoint) DO UPDATE SET encrypted_keys = excluded.encrypted_keys`)
        .bind(credential.endpoint, credential.encryptedKeys),
      DB.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'ai.credential_rotated', ?, NULL, ? WHERE changes() = 1`)
        .bind(actorId, id, Date.now()),
    ])
    return updated.meta.changes === 1
  }

  private groupWriteAccess(groupId: string) {
    return liveAccount('?1', `${siteStaffAccess('ai.config.write')} AND ${groupStaffAccess('groups.write', groupId)}`, '?2')
  }

  async canAssignGroup(groupId: string, actorId: string, session: string) {
    const row = await this.env.DB.prepare(`
      SELECT 1 FROM learner_groups g WHERE ${this.groupWriteAccess('g.id')} AND g.id = ?3
    `).bind(actorId, await digest(session), groupId).first()
    return !!row
  }

  async assignGroup(groupId: string, input: HostedAiGroupRouteInput, actorId: string, session: string) {
    const { DB } = this.env
    const token = await digest(session)
    const match = `${this.groupWriteAccess('?3')} AND (SELECT revision FROM hosted_ai_settings WHERE id = 1) = ?4`
    const change = input.profileId === null
      ? DB.prepare(`DELETE FROM hosted_ai_group_routes WHERE group_id = ?3 AND ${match}`)
        .bind(actorId, token, groupId, input.revision)
      : DB.prepare(`
        INSERT INTO hosted_ai_group_routes (group_id, profile_id, priority)
        SELECT ?3, ?5, ?6 WHERE ${match} AND EXISTS (SELECT 1 FROM learner_groups WHERE id = ?3)
          AND NOT EXISTS (SELECT 1 FROM hosted_ai_group_routes WHERE priority = ?6 AND group_id != ?3)
        ON CONFLICT(group_id) DO UPDATE SET profile_id = excluded.profile_id, priority = excluded.priority
      `).bind(actorId, token, groupId, input.revision, input.profileId, input.priority)
    const [updated] = await DB.batch([
      change,
      DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1 WHERE id = 1 AND changes() = 1'),
      DB.prepare(`
        INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'ai.group_assignment_updated', ?, ?, ? WHERE changes() = 1
      `).bind(actorId, groupId, input.profileId === null ? null : JSON.stringify({ profileId: input.profileId, priority: input.priority }), Date.now()),
    ])
    return updated.meta.changes === 1
  }
}
