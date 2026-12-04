import type { DraftGenerationInput, DraftQuestion, ManagerWorkspace, ResourceDraft } from '@testready/shared'
import { hostedRequest } from '@/app/http'

export type GeneratedDraft = Omit<ResourceDraft, 'revision'> & { revision: null }

export const generateApi = {
  generate: (input: DraftGenerationInput, signal: AbortSignal) =>
    hostedRequest<{ questions: DraftQuestion[] }>('/tools/generate', signal, 'POST', input),
  /** Collections the generated questions can be saved into. */
  workspace: (signal: AbortSignal) => hostedRequest<ManagerWorkspace>('/manager/workspace', signal),
  saveDraft: (draft: GeneratedDraft, signal: AbortSignal) =>
    hostedRequest<void>(`/manager/resources/${draft.id}`, signal, 'PUT', draft),
}
