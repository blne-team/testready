# Settings and files

**Status: being built in phase 1.** [Organization settings and quotas](../../workers/src/management/organizations/settings.ts) and [stored files](../../workers/src/platform/storage/stored-objects.ts) are built and tested, and so is [an organization's AI](../../workers/src/ai/settings.ts), but for the platform's default and skills. Upload grants come after the phase. Part of the [models](README.md). Design: [Organizations](../platform/organizations.md#settings).

## Tables

| Table | One row for |
| --- | --- |
| `platform_settings` | The platform: its optional AI default, and the bounds on what organizations may set |
| `organization_limits` | What an operator allows an organization in all |
| `organization_settings` | An organization: languages, registration, shared boards, trace retention, upload size, default quotas, and its page of the lesson guide |
| `member_quotas`, `group_quotas` | Quotas of one member or group |
| `ai_credentials`, `ai_profiles`, `ai_media_settings`, `ai_speech_voices`, `ai_settings` | AI keys, models, media, voices, and the default profile, allowance and system prompt |
| `ai_group_assignments`, `ai_member_allowances` | A group's model and allowance, and one member's allowance |
| `ai_daily_usage`, `platform_ai_usage` | Tokens by member and day, and an organization's use of the platform's key |
| `tutor_skills` | A skill |
| `stored_files`, `stored_file_uploads` | A claimed file, and an upload in parts |
| `upload_grants` | New: a one-time address an agent may send a file to |
| `audit_log`, `platform_audit` | An event in an organization, or on the platform |

The five site settings tables become `organization_settings` and `ai_settings`.

## How a value is found

| Value | Looked up in this order |
| --- | --- |
| A quota | The member's own, then the group with the lowest priority number, then the organization's default. Never more than the operator's bound |
| The model | The group assignment with the lowest priority number, then the organization's default, then the platform's |
| The daily allowance | The member's own, then that of the same group assignment, then the organization's default |
| The interface language | The learner's choice, then the browser's among those offered, then the default |

## Types

```ts
import type { AiCapability, AiSpeechVoice, LearnerQuotas, Locale } from '@testready/shared'

export interface OrganizationSettings {
  languages: { enabled: Locale[]; default: Locale; content: Locale }
  registration: { open: boolean; domains: string[]; groupId: string | null }
  /** The largest upload, how much of a board the tutor reads with a question, and the quotas members start with. */
  limits: { limits: { uploadBytes: number; tutorBoardTokens: number; tutorObjectChars: number }; quotas: LearnerQuotas }
  retention: { days: number }
  /** Whether members may connect agents, and the most of staff's work one may do, as a role. */
  agents: { allowed: boolean; roleId: string | null }
  /** Planned: they come with shared boards and with the MCP tools. */
  sharedBoards: boolean; lessonGuide: string
}
/** A section is saved with what it was when staff read it, so nobody overwrites a change they did not see. */
export interface SavedSection<T> { value: T; expected: T }
export interface OrganizationLimits { members: number | null; fileBytes: number | null; textBytes: number | null; platformAiTokens: number | null }

export interface AiConfiguration {
  revision: number; systemPrompt: string; dailyTokens: number; defaultProfileId: string | null; available: boolean
  /** Never the keys themselves. `groups` is how many groups are given the profile. */
  credentials: { id: string; endpoint: string; name: string }[]; profiles: { id: string; name: string; model: string; groups: number }[]
  media: { capability: AiCapability; provider: string; credentialId: string; model: string; voices: AiSpeechVoice[] }[]
}

export type StoredFileKind = 'question_image' | 'material_file' | 'board_image' | 'lecture_media' | 'narration_clip' | 'conversation_picture'
/** What `request_upload` answers. The token goes in a header, never in the address, so no log keeps it. */
export interface UploadGrant { url: string; headers: { Authorization: string; 'Content-Type': string; 'X-Content-SHA256': string }; maxBytes: number; expiresAt: number; fileId: string }
```

## Classes

```mermaid
classDiagram
  class SettingsRepository {
    +read()
    +save(section, value, expected)
    +setQuotas(holder, quotas, expected)
    +lessonGuide(topic)
  }
  class AiConfigurationRepository {
    +read() whole, at one revision
    +addCredential(input)
    +replaceKey(credential, key)
    +saveProfile(id, input)
    +saveMedia(setting)
    +assignGroup(group, input)
    +saveDailyTokens(tokens)
    +saveSystemPrompt(text)
  }
  class MemberAllowances {
    +of(member)
    +set(member, tokens, expected)
  }
  class StoredFiles {
    +storeFor(owner, kind, key, source)
    +store(key, bytes, type, metadata)
    +claim(kind, files) Statement
    +beginParts(owner, key, file)
    +serve(key, personal)
  }
  class UploadGrants {
    +request(kind, target, name, type, bytes, sha256) UploadGrant
    +receive(token, body)
  }
  class AuditLog {
    +entry(action, target, detail) Statement
    +read(cursor)
  }
  class SpeechAdapter {
    <<interface>>
    +speech(text, language, voice) audio
    +speechWithTimes(text, language, voice) audio and words
  }
  UploadGrants ..> StoredFiles
```

**An upload grant is checked twice,** when it is asked for and when the file arrives, by the whole access rule with the agent's own session. So both the person and the agent must still hold the permission: `content.write` on a collection's material, learning or lecture, or `personal.manage` on the person's own. It works once, for 15 minutes, for one file of the stated type, size and SHA-256, which R2 verifies as for any other upload.

### Upload grants on today's schema

These are built before organizations, so they start in this form:

```sql
CREATE TABLE upload_grants (
  token_digest TEXT PRIMARY KEY,
  agent_session TEXT NOT NULL REFERENCES sessions(token_digest) ON DELETE CASCADE,
  key TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0), sha256 TEXT NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX upload_grants_expiry ON upload_grants(expires_at);
CREATE INDEX upload_grants_session ON upload_grants(agent_session);
```

The organization's own page of the lesson guide comes with phase 1. Until then `lesson_guide` has only TestReady's.

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| A key or profile in use is not deleted | What was read at the revision the change names, and behind it foreign keys that only check |
| Only people enter, replace and delete keys | `inPersonOnly`, beside the routes' permission |
| A sealed key opens only for its record | The organization, id and endpoint are part of the seal |
| A file is served only through its kind's access rule | The statement that answers its key to `StoredFiles.serve` |
| Organizations share no file | An object's name in R2 begins with the organization's id |
| An upload in parts goes on only for whom it was begun | `stored_file_uploads.holder_id` |
| A stored file nobody claims is removed | The daily sweep, `sweepStoredFiles` |
| A setting stays within the platform's bounds | `SettingsRepository.save` |
