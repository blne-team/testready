import { shallowRef } from 'vue'
import type { LessonWorkspace } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { manager } from './api'

/**
 * A collection's learning workspace (spaces, lessons, publishable sources, practice editions and tutor guide), loaded
 * once when the Learning or Tutor guide tab first needs it and shared by both. `invalidate` marks it stale after a
 * change elsewhere in the collection, such as a newly published material or practice set.
 */
export function useLessonWorkspace(collectionId: () => string, onDenied: () => void) {
  const workspace = shallowRef<LessonWorkspace>()
  const task = useManagerTask(onDenied)
  let stale = true

  async function refresh(signal: AbortSignal) {
    const result = await manager(signal).lessons(collectionId())
    if (signal.aborted) return
    workspace.value = result
    stale = false
  }

  function ensure() {
    if (stale) return task.run(refresh, undefined, 'learningLoadError')
  }

  function invalidate() {
    stale = true
  }

  return { workspace, refresh, ensure, invalidate, ...task }
}
