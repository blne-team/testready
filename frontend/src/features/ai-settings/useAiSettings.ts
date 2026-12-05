import { onMounted, shallowRef } from 'vue'
import type { HostedAiSettingsView } from '@testready/shared'
import { aiApi } from './api'
import { useRequestTask } from '@/app/useRequestTask'

export function useAiSettings() {
  const snapshot = shallowRef<HostedAiSettingsView>()
  const task = useRequestTask()

  function load() {
    return task.run(async signal => {
      const result = await aiApi(signal).settings()
      if (!signal.aborted) snapshot.value = result
    }, undefined, 'workspaceAiLoadError')
  }

  onMounted(load)
  return { snapshot, load, ...task }
}
