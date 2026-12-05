import { shallowRef, onBeforeMount } from 'vue'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'

export function useLearningResource<T>(request: (signal: AbortSignal) => Promise<T>, fallback: MessageKey = 'learningLoadError') {
  const data = shallowRef<T>()
  const { busy, failure, message, run } = useRequestTask()

  function load() {
    return run(async signal => {
      const result = await request(signal)
      if (!signal.aborted) data.value = result
    }, undefined, fallback)
  }

  onBeforeMount(load)
  return { data, busy, failure, message, load }
}
