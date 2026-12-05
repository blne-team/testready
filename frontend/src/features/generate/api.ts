import type { DraftGenerationInput, Question, ManagerWorkspace } from '@testready/shared'
import { hostedRequest } from '@/app/http'

export const generateApi = {
  generate: (input: DraftGenerationInput, signal: AbortSignal) =>
    hostedRequest<{ questions: Question[] }>('/tools/generate', signal, 'POST', input),
  /** Collections the generated questions can be saved into. */
  workspace: (signal: AbortSignal) => hostedRequest<ManagerWorkspace>('/manager/workspace', signal),
  /** Saves generated questions as a new practice set draft `id` in a collection. */
  saveDraft: (id: string, draft: { collectionId: string; title: string; questions: Question[] }, signal: AbortSignal) =>
    hostedRequest<void>(`/manager/resources/${id}`, signal, 'PUT', { ...draft, revision: null }),
}
