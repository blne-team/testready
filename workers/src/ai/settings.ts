import { z } from 'zod'
import {
  aiEndpointError, aiSystemPromptLimits, hostedAiProviders, pageLimits, type AiCapability, type AiConfiguration, type AiCredential, type AiCredentialInput, type AiEndpointPolicy,
  type AiGroupAssignment, type AiGroupAssignmentInput, type AiMediaInput, type AiMediaSetting, type AiProfile, type AiProfileInput, type AiProfileSettings, type AiProvider, type AiSpeechVoice,
  type HostedAiProvider, type ItemPage,
} from '@testready/shared'
import type { Scope } from '../access/access'
import { ScopedRepository } from '../access/repository'
import { allowed } from '../access/sql/rule'
import { pageOf, type Bindings } from '../platform/web/http'
import { sortCursorOf, type SortCursor } from '../platform/web/request'
import { mediaVoicesColumn } from './media/capabilities'
import { endpointPolicy, openCredential, sealCredential } from './text/credentials'
import { hostedModel, listModels, profileModel, textCompletion, type HostedModel, type TextCompletion } from './text/model'

type CredentialRow = AiCredential & { sealedKey: string }
type SettingsRow = Pick<AiConfiguration, 'revision' | 'defaultProfileId' | 'dailyTokens' | 'systemPrompt'> & { skills: string }
interface Statement { sql: string; args: unknown[] }

/** Why a provider cannot connect with the selected key or model. */
export type AiConfigurationError = NonNullable<ReturnType<typeof aiEndpointError>> | 'ai_provider_settings'

/** The organization's system prompt as staff save it: trimmed, within `aiSystemPromptLimits`; empty sends none. */
export const systemPromptField = z.string().trim().max(aiSystemPromptLimits.chars)

/** SQL: the configuration is still at the revision staff read (?3), and they may change it. It guards every statement of a change. */
const editable = `(SELECT revision FROM ai_settings WHERE organization_id = ?1) = ?3 AND ${allowed('ai.config.write', '?1')}`

/** The statements that make `voices` speech's voices of particular languages. */
const speechVoices = (voices: AiSpeechVoice[]): Statement[] => [
  { sql: `DELETE FROM ai_speech_voices WHERE organization_id = ?1 AND ${editable}`, args: [] },
  ...voices.map(({ language, voice, speed }) => ({ sql: `INSERT INTO ai_speech_voices (organization_id, language, voice, speed) SELECT ?1, ?4, ?5, ?6 WHERE ${editable}`, args: [language, voice, speed] })),
]

/**
 * An organization's AI as its staff manage it, read whole at one revision: the keys, the model profiles and which is the
 * default, the media, the daily allowance and the system prompt, and which groups have a profile of their own. Every
 * change applies only at the revision that was read, while the person may still make it, moves the revision on and is
 * audited, in one batch. So what was read decides whether a key or profile is in use.
 */
export class AiConfigurationRepository extends ScopedRepository {
  private constructor(
    scope: Scope, private readonly env: Bindings, private readonly settings: SettingsRow, private readonly policy: AiEndpointPolicy,
    private readonly profiles: AiProfile[], private readonly credentials: CredentialRow[], private readonly media: AiMediaSetting[],
  ) { super(scope) }

  /** The configuration as it is now; null for whoever may not read it. */
  static async read(env: Bindings, scope: Scope) {
    const { db, organization, session } = scope
    const [settings, profiles, credentials, media] = await db.batch([
      db.prepare(`SELECT revision, default_profile AS defaultProfileId, daily_tokens AS dailyTokens, system_prompt AS systemPrompt,
          (SELECT json_group_array(name ORDER BY name) FROM tutor_skills WHERE organization_id = ?1 AND enabled = 1) AS skills
        FROM ai_settings WHERE organization_id = ?1 AND ${allowed('ai.config.read', '?1')}`).bind(organization, session),
      db.prepare(`SELECT p.id, p.name, p.provider, p.credential_id AS credentialId, c.endpoint, p.model, p.max_tokens AS maxTokens, p.temperature, p.top_p AS topP,
          p.reasoning_effort AS reasoningEffort, p.timeout_seconds AS timeoutSeconds, p.retries,
          (SELECT COUNT(*) FROM ai_group_assignments given WHERE given.organization_id = p.organization_id AND given.profile_id = p.id) AS groups
        FROM ai_profiles p JOIN ai_credentials c ON c.organization_id = p.organization_id AND c.id = p.credential_id WHERE p.organization_id = ? ORDER BY p.name, p.id`).bind(organization),
      db.prepare(`SELECT id, endpoint, name, created_at AS createdAt, updated_at AS updatedAt, sealed_key AS sealedKey
        FROM ai_credentials WHERE organization_id = ? ORDER BY name, id`).bind(organization),
      db.prepare(`SELECT m.capability, m.provider, m.credential_id AS credentialId, c.endpoint, m.model, m.voice, ${mediaVoicesColumn}
        FROM ai_media_settings m JOIN ai_credentials c ON c.organization_id = m.organization_id AND c.id = m.credential_id WHERE m.organization_id = ?`).bind(organization),
    ])
    const [row] = settings!.results as SettingsRow[]
    return row ? new AiConfigurationRepository(scope, env, row, endpointPolicy(env), profiles!.results as AiProfile[], credentials!.results as CredentialRow[],
      (media!.results as (Omit<AiMediaSetting, 'voices'> & { voices: string })[]).map(entry => ({ ...entry, voices: JSON.parse(entry.voices) as AiSpeechVoice[] }))) : null
  }

  get revision() { return this.settings.revision }

  /** Without the keys, which nobody reads back. */
  get view(): AiConfiguration {
    const chosen = this.profile(this.settings.defaultProfileId ?? '')
    return {
      // Pi still lists the model, and the deployment approves its key's endpoint.
      ...this.settings, skills: JSON.parse(this.settings.skills) as string[], available: !!chosen && !!profileModel(chosen) && !aiEndpointError(this.policy, chosen.provider, chosen.endpoint),
      endpointPolicy: this.policy, credentials: this.credentials.map(({ sealedKey: _key, ...credential }) => credential), profiles: this.profiles, media: this.media,
    }
  }

  profile(id: string) { return this.profiles.find(profile => profile.id === id) }
  credential(id: string) { return this.credentials.find(credential => credential.id === id) }
  offers(capability: AiCapability) { return this.media.some(setting => setting.capability === capability) }
  profileNamed(name: string) { return this.profiles.find(profile => profile.name.toLowerCase() === name.toLowerCase()) }
  credentialNamed(endpoint: string, name: string) { return this.credentials.find(credential => credential.endpoint === endpoint && credential.name === name) }
  /** Whether profile `id` is the default or a group's, which keeps it from being deleted. */
  profileInUse(id: string) { return this.settings.defaultProfileId === id || this.profile(id)!.groups > 0 }
  /** Whether a profile or media capability names credential `id`, which keeps it from being deleted. */
  credentialInUse(id: string) { return [...this.profiles, ...this.media].some(({ credentialId }) => credentialId === id) }

  /** Stored credential `id` with its key opened, when the deployment approves its endpoint; null when there is none. */
  private async key(provider: AiProvider, id: string): Promise<{ endpoint: string; apiKey: string } | { error: AiConfigurationError } | null> {
    const credential = this.credential(id)
    if (!credential) return null
    const error = aiEndpointError(this.policy, provider, credential.endpoint)
    if (error) return { error }
    return { endpoint: credential.endpoint, apiKey: await openCredential(this.env, { ...credential, organization: this.scope.organization, credentialId: id }) }
  }

  /** The models `provider` lists for key `credentialId`, or null when there is no such key. */
  async listModels(provider: HostedAiProvider, credentialId: string) {
    const key = await this.key(provider, credentialId)
    if (!key || 'error' in key) return key
    return { models: await listModels(provider, key.endpoint, key.apiKey) }
  }

  /** A completion on `settings`, to test them with before they are saved; null when their key does not exist. */
  async connect(settings: AiProfileSettings): Promise<{ model: HostedModel; complete: TextCompletion } | { error: AiConfigurationError } | null> {
    const key = await this.key(settings.provider, settings.credentialId)
    if (!key || 'error' in key) return key
    const metadata = profileModel({ ...settings, endpoint: key.endpoint })
    if (!metadata) return { error: 'ai_provider_settings' }
    const model = hostedModel(metadata, settings, key.apiKey)
    return { model, complete: textCompletion(model) }
  }

  /** The one write: `statements`, whose own arguments follow from ?4 and each of which `editable` guards. The last of them makes the change; whether it did. */
  private async change(statements: Statement[], entry: Parameters<ScopedRepository['audit']>[0], defaultProfile: string | null = null) {
    const results = await this.db.batch([
      ...statements.map(({ sql, args }) => this.prepare(sql, this.revision, ...args)),
      this.db.prepare('UPDATE ai_settings SET revision = revision + 1, default_profile = IFNULL(?2, default_profile) WHERE organization_id = ?1 AND changes() > 0 RETURNING revision')
        .bind(this.scope.organization, defaultProfile),
      this.audit(entry),
    ])
    return results[statements.length]!.results.length > 0
  }

  saveProfile(id: string, { name, makeDefault, provider, credentialId, model, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries }: AiProfileInput) {
    return this.change([{
      sql: `INSERT INTO ai_profiles (organization_id, id, name, provider, credential_id, model, max_tokens, temperature, top_p, reasoning_effort, timeout_seconds, retries)
        SELECT ?1, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14 WHERE ${editable}
        ON CONFLICT (organization_id, id) DO UPDATE SET name = excluded.name, provider = excluded.provider, credential_id = excluded.credential_id,
          model = excluded.model, max_tokens = excluded.max_tokens, temperature = excluded.temperature, top_p = excluded.top_p,
          reasoning_effort = excluded.reasoning_effort, timeout_seconds = excluded.timeout_seconds, retries = excluded.retries`,
      args: [id, name, provider, credentialId, model, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries],
    }], { action: 'ai.profile_saved', target: id, detail: { name, provider, endpoint: this.credential(credentialId)!.endpoint, model, credentialId, makeDefault } }, makeDefault ? id : null)
  }

  deleteProfile({ id, name }: AiProfile) {
    return this.change([{ sql: `DELETE FROM ai_profiles WHERE organization_id = ?1 AND id = ?4 AND ${editable}`, args: [id] }], { action: 'ai.profile_deleted', target: id, detail: { name } })
  }

  /** Seals and stores a new key. */
  async addCredential({ id, endpoint, name, apiKey }: AiCredentialInput) {
    const sealedKey = await this.seal(id, endpoint, apiKey)
    return this.change([{
      sql: `INSERT INTO ai_credentials (organization_id, id, endpoint, name, sealed_key, created_at, updated_at) SELECT ?1, ?4, ?5, ?6, ?7, ?8, ?8 WHERE ${editable}`,
      args: [id, endpoint, name, sealedKey, Date.now()],
    }], { action: 'ai.credential_added', target: id, detail: { name, endpoint } })
  }

  private seal(credentialId: string, endpoint: string, apiKey: string) {
    return sealCredential(this.env, { organization: this.scope.organization, credentialId, endpoint }, apiKey)
  }

  /**
   * What uses credential `credential`, to verify replacement key `apiKey` with: a completion for each profile, and speech
   * and transcription, tested as when they are saved. An error when one of them could not run on any key.
   */
  usesOf({ id, endpoint }: AiCredential, apiKey: string): { completions: TextCompletion[]; audio: AiMediaSetting[] } | { error: AiConfigurationError } {
    const profiles = this.profiles.filter(profile => profile.credentialId === id)
    const audio = this.media.filter(setting => setting.credentialId === id && setting.capability !== 'image')
    for (const { provider } of [...profiles, ...audio]) {
      const error = aiEndpointError(this.policy, provider, endpoint)
      if (error) return { error }
    }
    const models = profiles.map(profileModel)
    if (models.some(model => !model)) return { error: 'ai_provider_settings' }
    return { completions: profiles.map((profile, index) => textCompletion(hostedModel(models[index]!, profile, apiKey))), audio }
  }

  async replaceKey({ id, name, endpoint }: AiCredential, apiKey: string) {
    return this.change([{ sql: `UPDATE ai_credentials SET sealed_key = ?5, updated_at = ?6 WHERE organization_id = ?1 AND id = ?4 AND ${editable}`, args: [id, await this.seal(id, endpoint, apiKey), Date.now()] }],
      { action: 'ai.credential_replaced', target: id, detail: { name, endpoint } })
  }

  deleteCredential({ id, name, endpoint }: AiCredential) {
    return this.change([{ sql: `DELETE FROM ai_credentials WHERE organization_id = ?1 AND id = ?4 AND ${editable}`, args: [id] }], { action: 'ai.credential_deleted', target: id, detail: { name, endpoint } })
  }

  /** Resolves the key and voices once, so the save stores exactly the settings tested. */
  async prepareMedia(capability: AiCapability, { revision: _revision, ...input }: AiMediaInput) {
    const key = await this.key(input.provider, input.credentialId)
    if (!key || 'error' in key) return key
    const speech = capability === 'speech'
    const voice = speech ? input.voice ?? hostedAiProviders[input.provider].voice : null
    const voices = speech ? [...input.voices].sort((a, b) => a.language.localeCompare(b.language)) : []
    return { setting: { ...input, capability, endpoint: key.endpoint, voice, voices } satisfies AiMediaSetting, apiKey: key.apiKey }
  }

  /** Saves a media capability; speech's voices of particular languages replace the ones it had. */
  saveMedia(setting: AiMediaSetting) {
    const { capability, provider, credentialId, model, voice, voices } = setting
    return this.change([...capability === 'speech' ? speechVoices(voices) : [], {
      sql: `INSERT INTO ai_media_settings (organization_id, capability, provider, credential_id, model, voice) SELECT ?1, ?4, ?5, ?6, ?7, ?8 WHERE ${editable}
        ON CONFLICT (organization_id, capability) DO UPDATE SET provider = excluded.provider, credential_id = excluded.credential_id, model = excluded.model, voice = excluded.voice`,
      args: [capability, provider, credentialId, model, voice],
    }], { action: 'ai.media_saved', target: capability, detail: setting })
  }

  removeMedia(capability: AiCapability) {
    return this.change([...capability === 'speech' ? speechVoices([]) : [], { sql: `DELETE FROM ai_media_settings WHERE organization_id = ?1 AND capability = ?4 AND ${editable}`, args: [capability] }],
      { action: 'ai.media_removed', target: capability, detail: { capability } })
  }

  saveDailyTokens(dailyTokens: number) {
    return this.change([{ sql: `UPDATE ai_settings SET daily_tokens = ?4 WHERE organization_id = ?1 AND ${editable}`, args: [dailyTokens] }],
      { action: 'ai.daily_tokens_changed', target: this.scope.organization, detail: { dailyTokens } })
  }

  saveSystemPrompt(systemPrompt: string) {
    return this.change([{ sql: `UPDATE ai_settings SET system_prompt = ?4 WHERE organization_id = ?1 AND ${editable}`, args: [systemPrompt] }],
      { action: 'ai.system_prompt_changed', target: this.scope.organization, detail: { chars: systemPrompt.length } })
  }

  /** A page of the groups with a profile of their own that staff may see, in the order they apply. */
  async groups(cursor: SortCursor | null): Promise<ItemPage<AiGroupAssignment>> {
    const { results } = await this.prepare(`SELECT g.id, g.name, given.profile_id AS profileId, given.priority, given.daily_tokens AS dailyTokens
      FROM ai_group_assignments given JOIN groups g ON g.organization_id = given.organization_id AND g.id = given.group_id
      WHERE given.organization_id = ?1 AND ${allowed('groups.read', 'g.id')} ${cursor ? 'AND (given.priority, given.group_id) > (?3, ?4)' : ''}
      ORDER BY given.priority, given.group_id LIMIT ${pageLimits.aiGroups + 1}`, ...cursor ?? []).all<AiGroupAssignment>()
    const { page, last } = pageOf(results, pageLimits.aiGroups)
    return { items: page, nextCursor: last ? sortCursorOf(last.priority, last.id) : null }
  }

  /** Whether there is a group `id` staff may see, and whether it has a profile of its own. */
  async group(id: string) {
    const row = await this.prepare(`SELECT EXISTS (SELECT 1 FROM ai_group_assignments WHERE organization_id = ?1 AND group_id = ?3) AS assigned
      FROM groups g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${allowed('groups.read', 'g.id')}`, id).first<{ assigned: number }>()
    return row && { assigned: row.assigned === 1 }
  }

  assignGroup(id: string, { profileId, priority, dailyTokens }: AiGroupAssignmentInput) {
    return this.change([{
      sql: `INSERT INTO ai_group_assignments (organization_id, group_id, profile_id, priority, daily_tokens)
        SELECT ?1, g.id, ?5, ?6, ?7 FROM groups g WHERE g.organization_id = ?1 AND g.id = ?4 AND ${allowed('groups.read', 'g.id')} AND ${editable}
        ON CONFLICT (organization_id, group_id) DO UPDATE SET profile_id = excluded.profile_id, priority = excluded.priority, daily_tokens = excluded.daily_tokens`,
      args: [id, profileId, priority, dailyTokens],
    }], { action: 'ai.group_assigned', target: id, detail: { profileId, priority, dailyTokens } })
  }

  unassignGroup(id: string) {
    return this.change([{ sql: `DELETE FROM ai_group_assignments WHERE organization_id = ?1 AND group_id = ?4 AND ${allowed('groups.read', '?4')} AND ${editable}`, args: [id] }],
      { action: 'ai.group_unassigned', target: id })
  }
}
