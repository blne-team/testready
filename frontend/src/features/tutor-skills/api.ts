import type { Locale, TutorSkillInput, TutorSkillList, TutorSkillTrial } from '@testready/shared'
import { hostedRequest } from '@/app/http'

export type TutorSkillTrialInput = Omit<TutorSkillInput, 'enabled' | 'revision'> & { question: string; locale: Locale }

export function tutorSkillsApi(signal: AbortSignal) {
  return {
    list: () => hostedRequest<TutorSkillList>('/manager/ai/skills', signal),
    save: (id: string, input: TutorSkillInput) => hostedRequest<TutorSkillList>(`/manager/ai/skills/${encodeURIComponent(id)}`, signal, 'PUT', input),
    trial: (input: TutorSkillTrialInput) => hostedRequest<TutorSkillTrial>('/manager/ai/skills/trial', signal, 'POST', input),
  }
}
