import { shallowRef, onBeforeMount } from 'vue'
import { useRequestTask } from '@/app/useRequestTask'
import type { TextKey } from '@/i18n/messages'

export function useLearningResource<T>(request: (signal: AbortSignal) => Promise<T>, fallback: TextKey = 'learningLoadError') {
  const data = shallowRef<T>()
  const { failure, message, run } = useRequestTask()

  function load() {
    return run(async signal => {
      const result = await request(signal)
      if (!signal.aborted) data.value = result
    }, fallback)
  }

  onBeforeMount(load)
  return { data, failure, message, load }
}
