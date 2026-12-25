import type {
  AiCapability, AiConfiguration, AiConnectionInput, AiCredentialInput, AiCredentialRotationInput, AiDailyTokensInput, AiGroupAssignment, AiGroupAssignmentInput, AiMediaInput, AiProfileInput,
  AiSystemPromptInput, AiTestInput, TutorSkill, TutorSkillInput,
} from '@testready/shared'
import { about, whole } from '@/app/requests/data'
import { withQuery } from '@/app/requests/http'

const ai = about('settings')
const change = (path: string, method: 'POST' | 'PUT', input: object, signal: AbortSignal) => ai.send<AiConfiguration>(`/ai${path}`, signal, method, input)
const remove = (path: string, revision: number, signal: AbortSignal) => ai.send<AiConfiguration>(withQuery(`/ai${path}`, { revision: String(revision) }), signal, 'DELETE')

/** An organization's AI. Every change names the revision it was read at and answers it as it is now. */
export const aiApi = {
  read: () => ai.one<AiConfiguration>('/ai'),
  /** The groups with a model of their own, in the order they apply. */
  groups: () => whole(ai.list<AiGroupAssignment>('/ai/groups')),
  models: async (input: AiConnectionInput, signal: AbortSignal) => (await ai.send<{ models: string[] }>('/ai/models', signal, 'POST', input)).models,
  test: (input: AiTestInput, signal: AbortSignal) => ai.send<{ ok: true }>('/ai/test', signal, 'POST', input),
  addKey: (input: AiCredentialInput, signal: AbortSignal) => change('/credentials', 'POST', input, signal),
  replaceKey: (id: string, input: AiCredentialRotationInput, signal: AbortSignal) => change(`/credentials/${id}`, 'PUT', input, signal),
  deleteKey: (id: string, revision: number, signal: AbortSignal) => remove(`/credentials/${id}`, revision, signal),
  saveModel: (id: string, input: AiProfileInput, signal: AbortSignal) => change(`/profiles/${id}`, 'PUT', input, signal),
  deleteModel: (id: string, revision: number, signal: AbortSignal) => remove(`/profiles/${id}`, revision, signal),
  saveMedia: (capability: AiCapability, input: AiMediaInput, signal: AbortSignal) => change(`/media/${capability}`, 'PUT', input, signal),
  removeMedia: (capability: AiCapability, revision: number, signal: AbortSignal) => remove(`/media/${capability}`, revision, signal),
  assign: (group: string, input: AiGroupAssignmentInput, signal: AbortSignal) => change(`/groups/${group}`, 'PUT', input, signal),
  unassign: (group: string, revision: number, signal: AbortSignal) => remove(`/groups/${group}`, revision, signal),
  saveDailyTokens: (input: AiDailyTokensInput, signal: AbortSignal) => change('/daily-tokens', 'PUT', input, signal),
  skills: () => whole(ai.list<TutorSkill>('/ai/skills')),
  saveSkill: (id: string, input: TutorSkillInput, signal: AbortSignal) => ai.send<TutorSkill>(`/ai/skills/${id}`, signal, 'PUT', input),
  removeSkill: ({ id, revision }: TutorSkill, signal: AbortSignal) => ai.send<void>(withQuery(`/ai/skills/${id}`, { revision: String(revision) }), signal, 'DELETE'),
  saveSystemPrompt: (input: AiSystemPromptInput, signal: AbortSignal) => change('/system-prompt', 'PUT', input, signal),
}
