import type { TutorSkillInput, TutorSkillList } from '@testready/shared'
import { hostedRequest } from '@/app/http'

export const tutorSkillsApi = {
  list: (signal: AbortSignal) => hostedRequest<TutorSkillList>('/manager/ai/skills', signal),
  save: (id: string, input: TutorSkillInput, signal: AbortSignal) =>
    hostedRequest<TutorSkillList>(`/manager/ai/skills/${encodeURIComponent(id)}`, signal, 'PUT', input),
}
