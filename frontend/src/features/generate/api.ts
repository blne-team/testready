import type { DraftGenerationInput, Question } from '@testready/shared'
import { hostedRequest } from '@/app/http'

export const generateApi = {
  generate: (input: DraftGenerationInput, signal: AbortSignal) =>
    hostedRequest<{ questions: Question[] }>('/tools/generate', signal, 'POST', input),
}
