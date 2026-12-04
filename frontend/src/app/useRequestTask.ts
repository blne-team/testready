import { onUnmounted, ref } from 'vue'
import type { HostedErrorCode } from '@testready/shared'
import { HostedRequestError } from './http'
import type { MessageKey } from '@/i18n/messages'

/** Messages for error codes that tell the user something more specific than the status does. */
const codeMessages: Partial<Record<HostedErrorCode, MessageKey>> = {
  already_member: 'managerAlreadyMember',
  ai_unavailable: 'workspaceAiUnavailable',
  invalid_ai_output: 'workspaceAiInvalid',
  ai_endpoint_unavailable: 'workspaceAiEndpointUnavailable',
  ai_api_key_required: 'workspaceAiKeyRequired',
  ai_credential_name_taken: 'workspaceAiKeyNameTaken',
  ai_profile_name_taken: 'workspaceAiProfileNameTaken',
  ai_priority_taken: 'workspaceAiPriorityTaken',
  ai_provider_auth: 'workspaceAiProviderAuth',
  ai_provider_settings: 'workspaceAiProviderSettings',
  ai_provider_failed: 'workspaceAiProviderError',
  ai_completion_failed: 'workspaceAiCompletionFailed',
  tutor_image_rejected: 'workspaceTutorImageRejected',
  invalid_tutor_image: 'workspaceTutorImageInvalid',
  tutor_request_too_large: 'workspaceTutorImageInvalid',
  space_limit: 'requestSpaceLimit',
  canvas_limit: 'requestCanvasLimit',
  session_limit: 'requestSessionLimit',
  ai_daily_limit: 'tutorDailyLimit',
  tutor_skill_name_taken: 'tutorSkillNameTaken',
  tutor_skill_limit: 'tutorSkillLimit',
  cannot_delete_account: 'managerCannotDeleteAccount',
}

const statusMessages: Partial<Record<number, MessageKey>> = { 409: 'managerConflict', 400: 'managerInvalid', 429: 'savedRateLimited' }

/**
 * Runs one request at a time for a view and keeps the message to show for its outcome. A denied or expired session goes
 * to `onDenied`; other failures become the message for their error code, then their status, then `fallback`.
 */
export function useRequestTask(onDenied: (error: HostedRequestError) => void) {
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
      if (!(error instanceof HostedRequestError)) {
        message.value = fallback
        return
      }
      if (error.status === 401 || error.status === 403) {
        onDenied(error)
        return
      }
      message.value = (error.code && codeMessages[error.code]) ?? statusMessages[error.status] ?? fallback
    } finally {
      busy.value = false
    }
  }
  return { busy, message, run }
}
