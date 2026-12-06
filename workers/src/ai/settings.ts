import { normalizeAiEndpoint, type AiEndpointPolicy, type HostedAiProvider, type HostedAiGroupRoute, type HostedAiGroupRouteInput, type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettings, type HostedAiSettingsView, type NewHostedAiCredential } from '@testready/shared'
import { groupStaffAccess, liveAccount, siteStaffAccess } from '../platform/access-sql'
import { hostedModel, listModels, profileModel, textCompletion, type HostedModel, type TextCompletion } from './model'
import { auditStatement } from '../platform/audit'
import { digest } from '../platform/digest'
import type { Bindings } from '../platform/http'
import { HostedAiCredentials } from './credentials'

/**
 * `AI_ALLOWED_ENDPOINTS`: `*` lets managers enter any public HTTPS endpoint; otherwise a comma-separated list of base URLs.
 * An entry that is not a public HTTPS base URL is a deployment error, reported on every request that reads it.
 */
function endpointPolicy(env: Bindings): AiEndpointPolicy {
  const entries = (env.AI_ALLOWED_ENDPOINTS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const endpoints = entries.filter(value => value !== '*').map(value => {
    const endpoint = normalizeAiEndpoint(value)
    if (!endpoint) throw new Error('AI_ALLOWED_ENDPOINTS lists an entry that is not a public HTTPS base URL')
    return endpoint
  })
  return { any: entries.includes('*'), endpoints: [...new Set(endpoints)] }
}

/** `AI_CONFIG_ENCRYPTION_KEY`: 32 random bytes in base64. Without it, no provider endpoint is available. */
function encryptionSecret(env: Bindings) {
  const secret = env.AI_CONFIG_ENCRYPTION_KEY
  if (!secret) return null
  if (!/^[a-z0-9+/]{43}=$/i.test(secret)) throw new Error('AI_CONFIG_ENCRYPTION_KEY is not 32 bytes in base64')
  return secret
}

type StoredProfile = { id: string; settings: string }
type EndpointKeys = { endpoint: string; encryptedKeys: string }
type SavedProfile = Omit<HostedAiProfile, 'assigned'>

export type AiConfigurationError = 'ai_endpoint_unavailable' | 'ai_api_key_required' | 'ai_credential_name_taken' | 'ai_provider_settings' | 'ai_unavailable'

export class HostedAiConfiguration {
  private readonly endpointPolicy: AiEndpointPolicy
  private readonly credentials: HostedAiCredentials

  private constructor(
    private readonly env: Bindings,
    readonly revision: number,
    readonly defaultProfileId: string | null,
    private readonly current: HostedAiSettings | null,
    private readonly profiles: SavedProfile[],
    keys: EndpointKeys[],
    private readonly selectedProfileId: string | null = null,
    /** Tutor tokens each account may use per UTC day; read only by `manage`. */
    readonly dailyTokens = 0,
  ) {
    const secret = encryptionSecret(env)
    this.endpointPolicy = secret ? endpointPolicy(env) : { any: false, endpoints: [] }
    this.credentials = new HostedAiCredentials(env.AI_PROVIDER_KEYS, secret, this.endpointPolicy, keys)
  }

  static async manage(env: Bindings) {
    const [site, profiles, keys] = await env.DB.batch<StoredProfile & EndpointKeys & { revision: number; activeId: string | null; dailyTokens: number }>([
      env.DB.prepare('SELECT revision, active_profile AS activeId, daily_tokens AS dailyTokens FROM hosted_ai_settings WHERE id = 1'),
      env.DB.prepare('SELECT id, settings FROM hosted_ai_profiles'),
      env.DB.prepare('SELECT endpoint, encrypted_keys AS encryptedKeys FROM hosted_ai_endpoint_keys'),
    ])
    const settings = site.results[0]!
    const activeId = settings.activeId
    const rows = profiles.results.map(({ id, settings }) => {
      const profile = JSON.parse(settings) as HostedAiSettings & { name: string }
      return { ...profile, id }
    })
    const active = rows.find(profile => profile.id === activeId)
    return new HostedAiConfiguration(env, settings.revision, active?.id ?? null, active ?? null,
      rows, keys.results, null, settings.dailyTokens)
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
    const settings = row ? JSON.parse(row.settings) as HostedAiSettings : null
    const keys = settings && row?.encryptedKeys ? [{ endpoint: settings.endpoint, encryptedKeys: row.encryptedKeys }] : []
    return new HostedAiConfiguration(env, 0, null, settings, [], keys, row?.id ?? null)
  }

  get traceConfiguration() {
    const { model, provider, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries } = this.current!
    return { profileId: this.selectedProfileId, model, provider, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries }
  }

  /** Whether learners can use the profile: its model is still in pi's catalogue and its credential is configured. */
  get available() {
    return !!this.current && !!profileModel(this.current) && this.credentials.has(this.current.endpoint, this.current.credentialId)
  }

  get acceptsImages() {
    return this.available && profileModel(this.current!)?.input.includes('image') === true
  }

  async view(actorId: string, session: string): Promise<HostedAiSettingsView> {
    const { results: groups } = await this.env.DB.prepare(`
      SELECT g.id, g.name, route.profile_id AS profileId, route.priority,
        ${this.groupWriteAccess('g.id')} AS canAssign
      FROM learner_groups g LEFT JOIN hosted_ai_group_routes route ON route.group_id = g.id
      WHERE ${liveAccount('?1', `${siteStaffAccess('ai.config.read')} AND ${groupStaffAccess('groups.read', 'g.id')}`, '?2')}
      ORDER BY g.name, g.id
    `)
      .bind(actorId, await digest(session)).all<Omit<HostedAiGroupRoute, 'canAssign'> & { canAssign: number }>()
    const assigned = new Set(groups.map(group => group.profileId))
    return {
      revision: this.revision, available: this.available,
      defaultProfileId: this.defaultProfileId,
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

  async listModels(provider: HostedAiProvider, endpoint: string, credentialId: string | null, newCredential?: NewHostedAiCredential) {
    const credential = await this.credentials.resolve(endpoint, credentialId, newCredential)
    return credential.error ? credential : { models: await listModels(provider, endpoint, credential.apiKey) } as const
  }

  async connect(settings = this.current, newCredential?: NewHostedAiCredential): Promise<
    { model: HostedModel; complete: TextCompletion; error?: never } | { model?: never; complete?: never; error: AiConfigurationError }
  > {
    if (!settings) return { error: 'ai_unavailable' }
    const metadata = profileModel(settings)
    if (!metadata) return { error: 'ai_provider_settings' }
    const credential = await this.credentials.resolve(settings.endpoint, settings.credentialId, newCredential)
    if (credential.error) return credential
    const model = hostedModel(metadata, settings, credential.apiKey)
    return { model, complete: textCompletion(model) }
  }

  async saveProfile(profile: Pick<HostedAiProfileInput, 'profileId' | 'name' | 'makeDefault' | 'newCredential'>,
    settings: HostedAiSettings, actorId: string, session: string) {
    const { profileId, name, makeDefault, newCredential } = profile
    const credential = newCredential ? await this.credentials.add(settings.endpoint, newCredential) : null
    if (credential) settings = { ...settings, credentialId: credential.id }
    const { DB } = this.env
    const token = await digest(session)
    const [updated] = await DB.batch([
      DB.prepare(`
        INSERT INTO hosted_ai_profiles (id, settings)
        SELECT ?1, ?2
        WHERE (SELECT revision FROM hosted_ai_settings WHERE id = 1) = ?3 AND ${liveAccount('?4', siteStaffAccess('ai.config.write'), '?5')}
        ON CONFLICT(id) DO UPDATE SET settings = excluded.settings
      `).bind(profileId, JSON.stringify({ ...settings, name }), this.revision, actorId, token),
      DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = ?1 WHERE id = 1 AND changes() = 1')
        .bind(makeDefault ? profileId : this.defaultProfileId),
      auditStatement(DB, { actor: actorId, session: token, action: 'ai.configuration_updated', target: profileId, detail: {
        provider: settings.provider, endpoint: settings.endpoint, model: settings.model, credentialId: settings.credentialId, makeDefault,
      } }),
      ...(credential ? [DB.prepare(`
        INSERT INTO hosted_ai_endpoint_keys (endpoint, encrypted_keys)
        SELECT ?, ? WHERE changes() = 1
        ON CONFLICT(endpoint) DO UPDATE SET encrypted_keys = excluded.encrypted_keys
      `).bind(settings.endpoint, credential.encryptedKeys)] : []),
    ])
    return updated.meta.changes === 1
  }

  /** Sets the daily AI token allowance if `revision` is current and the session may edit AI configuration; audited. */
  static async saveDailyTokens(db: D1Database, input: { dailyTokens: number; revision: number }, actorId: string, session: string) {
    const token = await digest(session)
    const [updated] = await db.batch([
      db.prepare(`UPDATE hosted_ai_settings SET revision = revision + 1, daily_tokens = ?2
        WHERE id = 1 AND revision = ?1 AND ${liveAccount('?3', siteStaffAccess('ai.config.write'), '?4')}`)
        .bind(input.revision, input.dailyTokens, actorId, token),
      auditStatement(db, { actor: actorId, session: token, action: 'ai.daily_tokens_updated', target: 'hosted_ai_settings', detail: { dailyTokens: input.dailyTokens } }),
    ])
    return updated!.meta.changes === 1
  }

  /**
   * The re-encrypted credential and a completion for each profile that uses it, to test the new key with; null when no
   * profile uses the stored credential, or `ai_provider_settings` when one names a model pi no longer lists.
   */
  async prepareCredentialRotation(id: string, apiKey: string) {
    const credential = await this.credentials.replace(id, apiKey)
    if (!credential) return null
    const profiles = this.profiles.filter(profile => profile.credentialId === id && profile.endpoint === credential.endpoint)
    if (!profiles.length) return null
    const completions: TextCompletion[] = []
    for (const profile of profiles) {
      const model = profileModel(profile)
      if (!model) return { error: 'ai_provider_settings' } as const
      completions.push(textCompletion(hostedModel(model, profile, apiKey)))
    }
    return { ...credential, completions }
  }

  async rotateCredential(id: string, credential: { endpoint: string; encryptedKeys: string }, actorId: string, session: string) {
    const { DB } = this.env
    const token = await digest(session)
    const [updated] = await DB.batch([
      DB.prepare(`UPDATE hosted_ai_settings SET revision = revision + 1 WHERE id = 1 AND revision = ?1
        AND ${liveAccount('?2', siteStaffAccess('ai.config.write'), '?3')}`)
        .bind(this.revision, actorId, token),
      DB.prepare(`INSERT INTO hosted_ai_endpoint_keys (endpoint, encrypted_keys)
        SELECT ?, ? WHERE changes() = 1
        ON CONFLICT(endpoint) DO UPDATE SET encrypted_keys = excluded.encrypted_keys`)
        .bind(credential.endpoint, credential.encryptedKeys),
      auditStatement(DB, { actor: actorId, session: token, action: 'ai.credential_rotated', target: id }),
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
          AND EXISTS (SELECT 1 FROM hosted_ai_profiles WHERE id = ?5)
          AND NOT EXISTS (SELECT 1 FROM hosted_ai_group_routes WHERE priority = ?6 AND group_id != ?3)
        ON CONFLICT(group_id) DO UPDATE SET profile_id = excluded.profile_id, priority = excluded.priority
      `).bind(actorId, token, groupId, input.revision, input.profileId, input.priority)
    const [updated] = await DB.batch([
      change,
      DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1 WHERE id = 1 AND changes() = 1'),
      auditStatement(DB, { actor: actorId, session: token, action: 'ai.group_assignment_updated', target: groupId,
        detail: { profileId: input.profileId, priority: input.priority } }),
    ])
    return updated.meta.changes === 1
  }
}
