import { onMounted, shallowRef } from 'vue'
import type { HostedAiSettingsView } from '@exameow/shared'
import { manager } from '@/api/manager'
import { useManagerTask } from './useManagerTask'

export function useHostedAiSettings(onDenied: () => void) {
  const snapshot = shallowRef<HostedAiSettingsView>()
  const task = useManagerTask(onDenied)

  function load() {
    return task.run(async signal => {
      const result = await manager(signal).aiSettings()
      if (!signal.aborted) snapshot.value = result
    }, undefined, 'workspaceAiLoadError')
  }

  onMounted(load)
  return { snapshot, load, ...task }
}
