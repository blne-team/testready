import type {
  AiCapability, AiCredentialInput, AiCredentialRotationInput, AiMediaInput, HostedAiConnectionInput, HostedAiGroupRouteInput,
  HostedAiProfileInput, HostedAiSettingsView, HostedAiSystemPromptInput, HostedAiTestInput, HostedAiUsageInput,
} from '@testready/shared'
import { hostedRequest } from '@/app/http'
import { saveSessionSettings } from '@/app/session'

const path = (rest = '') => `/manager/ai${rest}`
const item = (kind: string, id: string) => path(`/${kind}/${encodeURIComponent(id)}`)

export const aiApi = {
  settings: (signal: AbortSignal) => hostedRequest<HostedAiSettingsView>(path(), signal),
  saveProfile: (id: string, input: HostedAiProfileInput, signal: AbortSignal) => saveSessionSettings<HostedAiSettingsView>(item('profiles', id), signal, 'PUT', input),
  deleteProfile: (id: string, revision: number, signal: AbortSignal) =>
    saveSessionSettings<HostedAiSettingsView>(`${item('profiles', id)}?revision=${revision}`, signal, 'DELETE'),
  addCredential: (input: AiCredentialInput, signal: AbortSignal) => hostedRequest<HostedAiSettingsView>(path('/credentials'), signal, 'POST', input),
  rotateCredential: (id: string, input: AiCredentialRotationInput, signal: AbortSignal) =>
    hostedRequest<HostedAiSettingsView>(item('credentials', id), signal, 'PUT', input),
  deleteCredential: (id: string, revision: number, signal: AbortSignal) =>
    hostedRequest<HostedAiSettingsView>(`${item('credentials', id)}?revision=${revision}`, signal, 'DELETE'),
  saveMedia: (capability: AiCapability, input: AiMediaInput, signal: AbortSignal) =>
    saveSessionSettings<HostedAiSettingsView>(item('media', capability), signal, 'PUT', input),
  removeMedia: (capability: AiCapability, revision: number, signal: AbortSignal) =>
    saveSessionSettings<HostedAiSettingsView>(`${item('media', capability)}?revision=${revision}`, signal, 'DELETE'),
  assignProfile: (groupId: string, input: HostedAiGroupRouteInput, signal: AbortSignal) =>
    saveSessionSettings<HostedAiSettingsView>(item('groups', groupId), signal, 'PUT', input),
  models: (input: HostedAiConnectionInput, signal: AbortSignal) => hostedRequest<{ models: string[] }>(path('/models'), signal, 'POST', input),
  test: (input: HostedAiTestInput, signal: AbortSignal) => hostedRequest<{ ok: true }>(path('/test'), signal, 'POST', input),
  usage: (input: HostedAiUsageInput, signal: AbortSignal) => saveSessionSettings<HostedAiSettingsView>(path('/usage'), signal, 'PUT', input),
  systemPrompt: (input: HostedAiSystemPromptInput, signal: AbortSignal) =>
    hostedRequest<HostedAiSettingsView>(path('/system-prompt'), signal, 'PUT', input),
}
