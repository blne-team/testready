import type { AssistantJob } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import type { Here } from './place'

/** What the assistant is called in each of its jobs, and what its button says. */
export const jobWords = {
  tutor: { name: 'assistantTutor', ask: 'assistantAskTutor' }, coach: { name: 'assistantCoach', ask: 'assistantAskCoach' }, guide: { name: 'assistantGuide', ask: 'assistantAskGuide' },
} as const satisfies Record<AssistantJob, { name: TextKey; ask: TextKey }>

/** What people ask in each job, to begin with. */
const starts = {
  tutor: ['assistantStartExplain', 'assistantStartWhy', 'assistantStartQuiz'], coach: ['assistantStartHint', 'assistantStartIdea'], guide: ['assistantStartNext', 'assistantStartMistakes', 'assistantStartFind'],
} as const satisfies Record<AssistantJob, readonly TextKey[]>
export const startsAt = (job: AssistantJob, { question }: Here): readonly TextKey[] =>
  job !== 'coach' || question === 'waits' ? starts[job] : question === 'wrong' ? ['assistantStartWrong', 'assistantStartSimilar'] : ['assistantStartWhy', 'assistantStartSimilar']

const looking: Record<string, TextKey> = { my_learning: 'assistantDoingRecords', my_mistakes: 'assistantDoingRecords', calculate: 'assistantDoingSums', use_skill: 'assistantThinking' }
/** What it is doing with a tool: most find or read something. */
export const doing = (tool: string | null): TextKey => tool ? looking[tool] ?? 'assistantDoingLook' : 'assistantThinking'
