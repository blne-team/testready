import type { QuestionMatch } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'

export const searchApi = {
  questions: (query: string, signal: AbortSignal) => hostedRequest<{ matches: QuestionMatch[] }>(withQuery('/tools/search', { q: query }), signal),
}
