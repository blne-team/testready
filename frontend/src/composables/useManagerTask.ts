import { onUnmounted, ref } from 'vue'
import { HostedRequestError } from '@/api/hosted'
import type { MessageKey } from '@/config/copy'

export function useManagerTask(onDenied: (error: HostedRequestError) => void) {
  const busy = ref(false)
  const message = ref<MessageKey | null>(null)
  const controller = new AbortController()
  onUnmounted(() => controller.abort())

  async function run(task: (signal: AbortSignal) => Promise<void>, success?: MessageKey, fallback: MessageKey = 'savedLoadError') {
    if (busy.value) return
    busy.value = true
    message.value = null
    try {
      await task(controller.signal)
      if (success) message.value = success
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof HostedRequestError && (error.status === 401 || error.status === 403)) {
        onDenied(error)
        return
      }
      if (error instanceof HostedRequestError && error.code === 'ai_unavailable') message.value = 'workspaceAiUnavailable'
      else if (error instanceof HostedRequestError && error.code === 'invalid_ai_output') message.value = 'workspaceAiInvalid'
      else if (error instanceof HostedRequestError && error.code === 'ai_endpoint_unavailable') message.value = 'workspaceAiEndpointUnavailable'
      else if (error instanceof HostedRequestError && error.code === 'ai_api_key_required') message.value = 'workspaceAiKeyRequired'
      else if (error instanceof HostedRequestError && error.code === 'ai_credential_name_taken') message.value = 'workspaceAiKeyNameTaken'
      else if (error instanceof HostedRequestError && error.code === 'ai_profile_name_taken') message.value = 'workspaceAiProfileNameTaken'
      else if (error instanceof HostedRequestError && error.code === 'ai_priority_taken') message.value = 'workspaceAiPriorityTaken'
      else if (error instanceof HostedRequestError && error.code === 'ai_provider_auth') message.value = 'workspaceAiProviderAuth'
      else if (error instanceof HostedRequestError && error.code === 'ai_provider_settings') message.value = 'workspaceAiProviderSettings'
      else if (error instanceof HostedRequestError && error.code === 'ai_provider_failed') message.value = 'workspaceAiProviderError'
      else if (error instanceof HostedRequestError && error.code === 'ai_completion_failed') message.value = 'workspaceAiCompletionFailed'
      else if (error instanceof HostedRequestError && error.code === 'tutor_image_rejected') message.value = 'workspaceTutorImageRejected'
      else if (error instanceof HostedRequestError && (error.code === 'invalid_tutor_image' || error.code === 'tutor_request_too_large')) message.value = 'workspaceTutorImageInvalid'
      else if (error instanceof HostedRequestError && error.status === 409) message.value = 'managerConflict'
      else if (error instanceof HostedRequestError && error.status === 400) message.value = 'managerInvalid'
      else if (error instanceof HostedRequestError && error.status === 429) message.value = 'savedRateLimited'
      else message.value = fallback
    } finally {
      busy.value = false
    }
  }
  return { busy, message, run }
}
