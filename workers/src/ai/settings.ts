import { z } from 'zod'
import {
  aiEndpointError, aiSystemPromptLimits, hostedAiProviders, type AccountAiAllowance, type AccountAiAllowanceInput, type AiCapability, type AiCredential, type AiCredentialInput,
  type AiEndpointPolicy, type AiMediaInput, type AiMediaSetting, type AiProvider, type AiSpeechVoice, type HostedAiGroupRoute, type HostedAiGroupRouteInput, type HostedAiProfile,
  type AuditAction, type HostedAiProfileInput, type HostedAiProvider, type HostedAiSettings, type HostedAiSettingsView,
} from '@testready/shared'
import { groupStaffAccess, liveAccount, siteStaffAccess } from '../platform/access-sql'
import { auditStatement, type AuditChange, type AuditEntry } from '../platform/audit'
import type { Bindings } from '../platform/http'
import { settingRowWrite, type SettingEditor } from '../platform/site-settings'
import { endpointPolicy, openCredential, sealCredential } from './credentials'
import { mediaVoicesColumn } from './capabilities'
import { accountAllowance, accountAllowanceOf } from './learner-model'
import { hostedModel, listModels, profileModel, textCompletion, type HostedModel, type TextCompletion } from './model'

type ProfileRow = Omit<HostedAiProfile, 'assigned'>
type CredentialRow = AiCredential & { sealedKey: string }

/** Why a provider cannot connect with the selected key or model. */
export type AiConfigurationError = NonNullable<ReturnType<typeof aiEndpointError>> | 'ai_provider_settings'

const profileColumns = `p.id, p.name, p.provider, p.credential_id AS credentialId, c.endpoint, p.model, p.max_tokens AS maxTokens,
  p.temperature, p.top_p AS topP, p.reasoning_effort AS reasoningEffort, p.timeout_seconds AS timeoutSeconds, p.retries`

/**
 * SQL: the AI configuration is still at the revision the editor read, and the editor's session is live with
 * `ai.config.write` and `access` (SQL over the editor as `actor`). Ends every guarded change, which `guarded` binds.
 */
const editable = (access = '1') => `(SELECT revision FROM hosted_ai_settings WHERE id = 1) = ?
  AND ${liveAccount('?', `${siteStaffAccess('ai.config.write')} AND ${access}`, '?')}`

/** The site's system prompt as an editor saves it: trimmed, within `aiSystemPromptLimits`; empty sends none. */
export const systemPromptField = z.string().trim().max(aiSystemPromptLimits.chars)

/** The statements that make `voices` speech's voices of particular languages, for `guarded`'s `then`. */
const speechVoiceStatements = (voices: AiSpeechVoice[]) => [
  { sql: 'DELETE FROM ai_speech_voices WHERE $moved', args: [] },
  ...voices.map(({ language, voice, speed }) => ({ sql: 'INSERT INTO ai_speech_voices (language, voice, speed) SELECT ?, ?, ? WHERE $moved', args: [language, voice, speed] })),
]

/**
 * The site's AI configuration as AI configuration editors manage it in Manage → AI, at one revision: the keys, the model
 * profiles and the site default, the media capabilities, group assignments, the default daily allowance and the site's
 * system prompt. Every change
 * is a guarded write: it applies only at the revision the editor read, while the editor may still change the
 * configuration, moves the revision on and is audited in the same batch.
 */
export class HostedAiConfiguration {
  private constructor(
    private readonly env: Bindings,
    readonly revision: number,
    readonly defaultProfileId: string | null,
    private readonly dailyTokens: number,
    private readonly systemPrompt: string,
    private readonly policy: AiEndpointPolicy,
    private readonly profiles: ProfileRow[],
    private readonly credentials: CredentialRow[],
    private readonly media: AiMediaSetting[],
    private readonly assignments: { groupId: string; profileId: string }[],
  ) {}

  static async manage(env: Bindings) {
    const { DB } = env
    const [site, profiles, credentials, media, routes] = await DB.batch([
      DB.prepare(`SELECT revision, active_profile AS defaultProfileId, daily_tokens AS dailyTokens, system_prompt AS systemPrompt
        FROM hosted_ai_settings WHERE id = 1`),
      DB.prepare(`SELECT ${profileColumns} FROM hosted_ai_profiles p JOIN ai_credentials c ON c.id = p.credential_id ORDER BY p.name, p.id`),
      DB.prepare(`SELECT id, endpoint, name, created_at AS createdAt, updated_at AS updatedAt, sealed_key AS sealedKey
        FROM ai_credentials ORDER BY name, id`),
      DB.prepare(`SELECT m.capability, m.provider, m.credential_id AS credentialId, c.endpoint, m.model, m.voice, ${mediaVoicesColumn}
        FROM ai_media_settings m JOIN ai_credentials c ON c.id = m.credential_id`),
      DB.prepare('SELECT group_id AS groupId, profile_id AS profileId FROM hosted_ai_group_routes'),
    ])
    const { revision, defaultProfileId, dailyTokens, systemPrompt } = site!.results[0] as
      { revision: number; defaultProfileId: string | null; dailyTokens: number; systemPrompt: string }
    return new HostedAiConfiguration(env, revision, defaultProfileId, dailyTokens, systemPrompt, endpointPolicy(env), profiles!.results as ProfileRow[],
      credentials!.results as CredentialRow[],
      (media!.results as (Omit<AiMediaSetting, 'voices'> & { voices: string })[]).map(row => ({ ...row, voices: JSON.parse(row.voices) as AiSpeechVoice[] })),
      routes!.results as { groupId: string; profileId: string }[])
  }

  /** Whether `profile` can run: pi still lists its model, and the deployment approves its key's endpoint. */
  private runs(profile: ProfileRow) {
    return !!profileModel(profile) && !aiEndpointError(this.policy, profile.provider, profile.endpoint)
  }

  /** The configuration as editor `editor` may read it, with the groups it may see and assign. */
  async view({ actor, session }: SettingEditor): Promise<HostedAiSettingsView> {
    const { results: groups } = await this.env.DB.prepare(`
      SELECT g.id, g.name, route.profile_id AS profileId, route.priority, route.daily_tokens AS dailyTokens,
        ${this.groupWriteAccess('g.id')} AS canAssign
      FROM learner_groups g LEFT JOIN hosted_ai_group_routes route ON route.group_id = g.id
      WHERE ${liveAccount('?1', `${siteStaffAccess('ai.config.read')} AND ${groupStaffAccess('groups.read', 'g.id')}`, '?2')}
      ORDER BY g.name, g.id
    `).bind(actor, session).all<Omit<HostedAiGroupRoute, 'canAssign'> & { canAssign: number }>()
    const defaultProfile = this.profiles.find(profile => profile.id === this.defaultProfileId)
    return {
      revision: this.revision, available: !!defaultProfile && this.runs(defaultProfile),
      defaultProfileId: this.defaultProfileId, endpointPolicy: this.policy,
      credentials: this.credentials.map(({ sealedKey: _key, ...credential }) => credential),
      profiles: this.profiles.map(profile => ({ ...profile, assigned: this.assigned(profile.id) })),
      media: this.media,
      groups: groups.map(group => ({ ...group, canAssign: group.canAssign === 1 })),
      dailyTokens: this.dailyTokens,
      systemPrompt: this.systemPrompt,
    }
  }

  hasProfile(id: string) {
    return this.profiles.some(profile => profile.id === id)
  }

  nameInUse(id: string, name: string) {
    return this.profiles.some(profile => profile.id !== id && profile.name.toLowerCase() === name.toLowerCase())
  }

  credentialNameInUse(endpoint: string, name: string) {
    return this.credentials.some(credential => credential.endpoint === endpoint && credential.name === name)
  }

  /** Stored credential `id` with its key opened, when the deployment approves its endpoint; null when there is none. */
  private async key(provider: AiProvider, id: string): Promise<{ endpoint: string; apiKey: string } | { error: AiConfigurationError } | null> {
    const credential = this.credentials.find(row => row.id === id)
    if (!credential) return null
    const error = aiEndpointError(this.policy, provider, credential.endpoint)
    if (error) return { error }
    return { endpoint: credential.endpoint, apiKey: await openCredential(this.env, { ...credential, credentialId: id }) }
  }

  /** The models `provider` lists for key `credentialId`, or null when there is no such key. */
  async listModels(provider: HostedAiProvider, credentialId: string) {
    const key = await this.key(provider, credentialId)
    if (!key || 'error' in key) return key
    return { models: await listModels(provider, key.endpoint, key.apiKey) }
  }

  /** A completion on `settings`, to test them with before they are saved; null when their key does not exist. */
  async connect(settings: HostedAiSettings): Promise<{ model: HostedModel; complete: TextCompletion } | { error: AiConfigurationError } | null> {
    const key = await this.key(settings.provider, settings.credentialId)
    if (!key || 'error' in key) return key
    const metadata = profileModel({ ...settings, endpoint: key.endpoint })
    if (!metadata) return { error: 'ai_provider_settings' }
    const model = hostedModel(metadata, settings, key.apiKey)
    return { model, complete: textCompletion(model) }
  }

  /**
   * The one write of the AI configuration: runs `change` (whose SQL ends with the `editable` guard, after its own `args`),
   * then moves the revision on with the site default `defaultProfile` when given, records `audit`, and runs the statements
   * `then` (rows the change brings with it), each only when the change was made.
   */
  private async guarded<A extends AuditAction>({ actor, session }: SettingEditor, change: { sql: string; args: unknown[] },
    audit: AuditChange<A>, { defaultProfile, then = [] }: { defaultProfile?: string; then?: { sql: string; args: unknown[] }[] } = {}) {
    const { DB } = this.env
    // A statement of `then` applies only at the revision this change moved the configuration to.
    const moved = `(SELECT revision FROM hosted_ai_settings WHERE id = 1) = ${this.revision + 1}`
    const [updated] = await DB.batch([
      DB.prepare(change.sql).bind(...change.args, this.revision, actor, session),
      DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = COALESCE(?, active_profile) WHERE id = 1 AND changes() > 0')
        .bind(defaultProfile ?? null),
      auditStatement(DB, { ...audit, actor, session } as AuditEntry<A>),
      ...then.map(statement => DB.prepare(statement.sql.replaceAll('$moved', moved)).bind(...statement.args)),
    ])
    return updated!.meta.changes > 0
  }

  /** Whether a group is assigned profile `id`. */
  private assigned(id: string) {
    return this.assignments.some(assignment => assignment.profileId === id)
  }

  async saveProfile(id: string, input: HostedAiProfileInput, editor: SettingEditor) {
    const { name, makeDefault, provider, credentialId, model, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries } = input
    const endpoint = this.credentials.find(credential => credential.id === credentialId)!.endpoint
    return this.guarded(editor, {
      sql: `INSERT INTO hosted_ai_profiles (id, name, provider, credential_id, model, max_tokens, temperature, top_p, reasoning_effort,
          timeout_seconds, retries)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${editable()}
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, provider = excluded.provider, credential_id = excluded.credential_id,
          model = excluded.model, max_tokens = excluded.max_tokens, temperature = excluded.temperature, top_p = excluded.top_p,
          reasoning_effort = excluded.reasoning_effort, timeout_seconds = excluded.timeout_seconds, retries = excluded.retries`,
      args: [id, name, provider, credentialId, model, maxTokens, temperature, topP, reasoningEffort, timeoutSeconds, retries],
    }, { action: 'ai.configuration_updated', target: id, detail: { provider, endpoint, model, credentialId, makeDefault } }, { defaultProfile: makeDefault ? id : undefined })
  }

  /** Whether profile `id` is the site default or assigned to a group, which keeps it from being deleted. */
  profileInUse(id: string) {
    return this.defaultProfileId === id || this.assigned(id)
  }

  /** Deletes profile `id` while it is neither the site default nor assigned to a group. */
  deleteProfile(id: string, editor: SettingEditor) {
    const { name } = this.profiles.find(profile => profile.id === id)!
    return this.guarded(editor, {
      sql: `DELETE FROM hosted_ai_profiles WHERE id = ? AND id IS NOT (SELECT active_profile FROM hosted_ai_settings WHERE id = 1)
        AND NOT EXISTS (SELECT 1 FROM hosted_ai_group_routes WHERE profile_id = ?) AND ${editable()}`,
      args: [id, id],
    }, { action: 'ai.profile_deleted', target: id, detail: { name } })
  }

  /** Seals and stores a new key for `endpoint`. */
  async addCredential({ id, endpoint, name, apiKey }: AiCredentialInput, editor: SettingEditor) {
    const sealedKey = await sealCredential(this.env, id, endpoint, apiKey)
    const now = Date.now()
    return this.guarded(editor, {
      sql: `INSERT INTO ai_credentials (id, endpoint, name, sealed_key, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${editable()}`,
      args: [id, endpoint, name, sealedKey, now, now],
    }, { action: 'ai.credential_added', target: id, detail: { name, endpoint } })
  }

  hasCredential(id: string) {
    return this.credentials.some(credential => credential.id === id)
  }

  /** Whether a profile or media capability names credential `id`, which keeps it from being deleted. */
  credentialInUse(id: string) {
    return this.profiles.some(profile => profile.credentialId === id) || this.media.some(setting => setting.credentialId === id)
  }

  /**
   * Replacing credential `id` with `apiKey`: the key sealed for storage and a completion for each profile that uses it, to
   * verify the new key with; null when there is no such key, or `ai_provider_settings` when a profile names a model pi no
   * longer lists. Speech and transcription are tested with the same probes as a media save.
   */
  async prepareCredentialRotation(id: string, apiKey: string) {
    const credential = this.credentials.find(row => row.id === id)
    if (!credential) return null
    const profiles = this.profiles.filter(row => row.credentialId === id)
    const audio = this.media.filter(setting => setting.credentialId === id && setting.capability !== 'image')
    for (const { provider } of [...profiles, ...audio]) {
      const error = aiEndpointError(this.policy, provider, credential.endpoint)
      if (error) return { error } as const
    }
    const completions: TextCompletion[] = []
    for (const profile of profiles) {
      const model = profileModel(profile)
      if (!model) return { error: 'ai_provider_settings' } as const
      completions.push(textCompletion(hostedModel(model, profile, apiKey)))
    }
    return { sealedKey: await sealCredential(this.env, id, credential.endpoint, apiKey), completions, audio }
  }

  rotateCredential(id: string, sealedKey: string, editor: SettingEditor) {
    return this.guarded(editor, {
      sql: `UPDATE ai_credentials SET sealed_key = ?, updated_at = ? WHERE id = ? AND ${editable()}`, args: [sealedKey, Date.now(), id],
    }, { action: 'ai.credential_rotated', target: id })
  }

  /** Deletes credential `id` while no profile or media capability names it. */
  deleteCredential(id: string, editor: SettingEditor) {
    const { name, endpoint } = this.credentials.find(credential => credential.id === id)!
    return this.guarded(editor, {
      sql: `DELETE FROM ai_credentials WHERE id = ? AND NOT EXISTS (SELECT 1 FROM hosted_ai_profiles WHERE credential_id = ?)
        AND NOT EXISTS (SELECT 1 FROM ai_media_settings WHERE credential_id = ?) AND ${editable()}`,
      args: [id, id, id],
    }, { action: 'ai.credential_deleted', target: id, detail: { name, endpoint } })
  }

  /** Resolve the key and voices once so the save stores exactly the settings tested. */
  async prepareMedia(capability: AiCapability, input: Omit<AiMediaInput, 'revision'>) {
    const key = await this.key(input.provider, input.credentialId)
    if (!key || 'error' in key) return key
    const speech = capability === 'speech'
    const voice = speech ? input.voice ?? hostedAiProviders[input.provider].voice : null
    const voices = speech ? [...input.voices].sort((a, b) => a.language.localeCompare(b.language)) : []
    return { setting: { ...input, capability, endpoint: key.endpoint, voice, voices } satisfies AiMediaSetting, apiKey: key.apiKey }
  }

  /** Saves media capability `setting`; speech's voices of particular languages replace the ones it had. */
  saveMedia({ capability, provider, credentialId, endpoint, model, voice, voices }: AiMediaSetting, editor: SettingEditor) {
    return this.guarded(editor, {
      sql: `INSERT INTO ai_media_settings (capability, provider, credential_id, model, voice) SELECT ?, ?, ?, ?, ? WHERE ${editable()}
        ON CONFLICT(capability) DO UPDATE SET provider = excluded.provider, credential_id = excluded.credential_id,
          model = excluded.model, voice = excluded.voice`,
      args: [capability, provider, credentialId, model, voice],
    }, { action: 'ai.media_saved', target: capability, detail: { capability, provider, credentialId, endpoint, model, voice, voices } },
    { then: capability === 'speech' ? speechVoiceStatements(voices) : [] })
  }

  offers(capability: AiCapability) {
    return this.media.some(setting => setting.capability === capability)
  }

  removeMedia(capability: AiCapability, editor: SettingEditor) {
    return this.guarded(editor, { sql: `DELETE FROM ai_media_settings WHERE capability = ? AND ${editable()}`, args: [capability] },
      { action: 'ai.media_removed', target: capability, detail: { capability } }, { then: capability === 'speech' ? speechVoiceStatements([]) : [] })
  }

  /** Sets the site default daily allowance. */
  saveDailyTokens(dailyTokens: number, editor: SettingEditor) {
    return this.guarded(editor, { sql: `UPDATE hosted_ai_settings SET daily_tokens = ? WHERE id = 1 AND ${editable()}`, args: [dailyTokens] },
      { action: 'ai.daily_tokens_updated', target: 'hosted_ai_settings', detail: { dailyTokens } })
  }

  /** Sets the site's system prompt; audited by its length. */
  saveSystemPrompt(systemPrompt: string, editor: SettingEditor) {
    return this.guarded(editor, { sql: `UPDATE hosted_ai_settings SET system_prompt = ? WHERE id = 1 AND ${editable()}`, args: [systemPrompt] },
      { action: 'ai.system_prompt_updated', target: 'hosted_ai_settings', detail: { chars: systemPrompt.length } })
  }

  private groupWriteAccess(groupId: string) {
    return liveAccount('?1', `${siteStaffAccess('ai.config.write')} AND ${groupStaffAccess('groups.write', groupId)}`, '?2')
  }

  /** Whether editor `editor` may assign group `groupId`: it may edit the AI configuration and write the group. */
  async canAssignGroup(groupId: string, { actor, session }: SettingEditor) {
    const row = await this.env.DB.prepare(`
      SELECT 1 FROM learner_groups g WHERE ${this.groupWriteAccess('g.id')} AND g.id = ?3
    `).bind(actor, session, groupId).first()
    return !!row
  }

  /** Whether group `groupId` has a profile assigned. */
  groupAssigned(groupId: string) {
    return this.assignments.some(assignment => assignment.groupId === groupId)
  }

  /**
   * Sets group `groupId`'s profile, priority and daily allowance, or removes its assignment when `profileId` is null, as
   * an editor who may also write the group; the profile must exist.
   */
  assignGroup(groupId: string, { profileId, priority, dailyTokens }: Omit<HostedAiGroupRouteInput, 'revision'>, editor: SettingEditor) {
    const audit = { action: 'ai.group_assignment_updated', target: groupId, detail: { profileId, priority, dailyTokens } } as const
    if (profileId === null) {
      return this.guarded(editor, {
        sql: `DELETE FROM hosted_ai_group_routes WHERE group_id = ?
          AND ${editable(groupStaffAccess('groups.write', 'hosted_ai_group_routes.group_id'))}`,
        args: [groupId],
      }, audit)
    }
    return this.guarded(editor, {
      sql: `INSERT INTO hosted_ai_group_routes (group_id, profile_id, priority, daily_tokens)
        SELECT g.id, ?, ?, ? FROM learner_groups g WHERE g.id = ? AND EXISTS (SELECT 1 FROM hosted_ai_profiles WHERE id = ?)
          AND ${editable(groupStaffAccess('groups.write', 'g.id'))}
        ON CONFLICT(group_id) DO UPDATE SET profile_id = excluded.profile_id, priority = excluded.priority, daily_tokens = excluded.daily_tokens`,
      args: [profileId, priority, dailyTokens, groupId, profileId],
    }, audit)
  }
}

/**
 * Sets account `accountId`'s own daily allowance (null removes it), when it still is `expected`, as an editor of the AI
 * configuration who may read the account directory; audited. The allowance the account has now, or null when nothing changed.
 * An account's allowance is edited in the account directory, not in the AI configuration's view, so it is guarded by the
 * value the editor read and leaves the configuration's revision alone: setting one never makes an open AI page stale.
 */
export async function saveAccountAllowance(db: D1Database, accountId: string, { dailyTokens, expected }: AccountAiAllowanceInput,
  editor: SettingEditor): Promise<AccountAiAllowance | null> {
  const [updated, , allowance] = await db.batch([
    ...settingRowWrite(db, editor, {
      table: 'ai_account_allowances', key: 'user_id', id: accountId, parent: 'SELECT 1 FROM users WHERE id = ?1',
      access: ['ai.config.write', 'accounts.read'],
    }, dailyTokens === null ? null : { daily_tokens: dailyTokens }, expected === null ? null : { daily_tokens: expected },
    { action: 'ai.account_allowance_updated', target: accountId, detail: { dailyTokens } }),
    db.prepare(`SELECT ${accountAllowance('?1')} AS allowance`).bind(accountId),
  ])
  return updated!.meta.changes > 0 ? accountAllowanceOf((allowance!.results[0] as { allowance: string }).allowance) : null
}
