import { inject, provide, type InjectionKey, type Ref } from 'vue'
import type { LearningOverview } from '@testready/shared'

interface StudiedLearningContext {
  overview: Readonly<Ref<LearningOverview>>
  /** Reads it again, once more of it opens. */
  reload: () => Promise<void>
  /** A lecture tells how far the learner got in it, which the learning's other pages show. */
  studied: (lecture: string, progress: Pick<LearningOverview['lectures'][number], 'started' | 'completed'>) => void
}
const key: InjectionKey<StudiedLearningContext> = Symbol('studied learning')

/** The learning every page beneath it is about, read once by the page that holds them. */
export const provideLearning = (context: StudiedLearningContext) => provide(key, context)
export function useLearning() {
  const context = inject(key)
  if (!context) throw new Error('This page belongs inside a learning')
  return context
}
