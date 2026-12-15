import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'
import { canLearn, type LearningOverview } from '@testready/shared'
import { useHostedSession } from '@/app/session'

const overviewKey: InjectionKey<ComputedRef<LearningOverview | undefined>> = Symbol('learning overview')

export function provideLearningOverview(overview: ComputedRef<LearningOverview | undefined>) {
  provide(overviewKey, overview)
}

export function useLearningOverview() {
  const overview = inject(overviewKey)!
  return computed(() => overview.value!)
}

/** What the signed-in account may do in a learning; the shell's `AccessGate` opens Learning's pages only to a signed-in account. */
export function useLearningAccess() {
  const session = useHostedSession()
  const permits = (operation: Parameters<typeof canLearn>[1]) => computed(() => canLearn(session.account!, operation))
  return {
    canUseBoards: permits('learning.boards'),
    canReadPractice: permits('practice.read'),
    canPractise: permits('practice.write'),
    canAsk: computed(() => !!session.account?.tutorModel && canLearn(session.account, 'ai.learning_explain')),
  }
}
