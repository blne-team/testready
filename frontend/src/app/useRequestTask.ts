import { onUnmounted, ref } from 'vue'
import type { HostedErrorCode } from '@testready/shared'
import { useHostedSession } from './session'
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
  tutor_steer_limit: 'workspaceTutorSteerLimit',
  invalid_tutor_image: 'workspaceTutorImageInvalid',
  tutor_request_too_large: 'workspaceTutorImageInvalid',
  lecture_changed: 'lectureChanged',
  learning_limit: 'learningLimit',
  learning_sources_changed: 'learningSourcesChanged',
  board_limit: 'boardLimit',
  syllabus_limit: 'syllabusLimit',
  material_limit: 'learningMaterialLimit',
  image_limit: 'requestImageLimit',
  agent_request_invalid: 'agentConnectInvalid',
  agent_limit: 'agentConnectLimit',
  session_limit: 'requestSessionLimit',
  ai_daily_limit: 'tutorDailyLimit',
  tutor_skill_name_taken: 'tutorSkillNameTaken',
  tutor_skill_limit: 'tutorSkillLimit',
  cannot_delete_account: 'managerCannotDeleteAccount',
}

const statusMessages: Partial<Record<number, MessageKey>> = { 409: 'managerConflict', 400: 'managerInvalid', 429: 'savedRateLimited' }

export function requestMessage(error: unknown, fallback: MessageKey): MessageKey {
  if (!(error instanceof HostedRequestError)) return fallback
  return (error.code && codeMessages[error.code]) ?? statusMessages[error.status] ?? fallback
}

/**
 * Runs one request at a time for a view and keeps the message to show for its outcome. A denied or expired session goes
 * to `onDenied`; other failures become the message for their error code, then their status, then `fallback`.
 */
export function useRequestTask(onDenied?: (error: HostedRequestError) => void) {
  const session = useHostedSession()
  const busy = ref(false)
  const failure = ref<{ status: number; code?: HostedErrorCode } | null>(null)
  const message = ref<MessageKey | null>(null)
  const successMessage = ref<MessageKey | null>(null)
  const controller = new AbortController()
  onUnmounted(() => controller.abort())

  async function run(task: (signal: AbortSignal) => Promise<void>, success?: MessageKey, fallback: MessageKey = 'savedLoadError') {
    if (busy.value) return
    busy.value = true
    message.value = null
    failure.value = null
    successMessage.value = null
    try {
      await task(controller.signal)
      if (success && !controller.signal.aborted) successMessage.value = success
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof HostedRequestError) {
        failure.value = { status: error.status, code: error.code }
        if (error.status === 401 || error.status === 403) {
          session.handleDenied(error)
          message.value = 'workspacePageDenied'
          onDenied?.(error)
          return
        }
      }
      message.value = requestMessage(error, fallback)
    } finally {
      busy.value = false
    }
  }
  return { busy, message, failure, successMessage, run }
}
