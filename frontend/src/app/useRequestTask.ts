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
  tutor_request_too_large: 'workspaceTutorImageInvalid',
  exam_changed: 'examChanged',
  lecture_changed: 'lectureChanged',
  narration_failed: 'lectureNarrationFailed',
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
  tutor_reply_limit: 'tutorReplyLimit',
  tutor_skill_name_taken: 'tutorSkillNameTaken',
  tutor_skill_limit: 'tutorSkillLimit',
  no_mistakes: 'practiceNoMistakes',
  attempt_not_found: 'savedMissing',
  invalid_action: 'practiceInvalidAction',
  details_changed: 'boardDetailsChanged',
  conversation_changed: 'learningChatChanged',
  image_provider_unavailable: 'requestImageProviderUnavailable',
  service_unavailable: 'requestServiceUnavailable',
  cannot_delete_account: 'managerCannotDeleteAccount',
  email_taken: 'managerEmailTaken',
  sign_in_provider_taken: 'siteSignInProviderTaken',
  sign_in_provider_unreachable: 'siteSignInProviderUnreachable',
  sign_in_failed: 'signInRejected',
  link_invalid: 'joinLinkInvalid',
  passkey_failed: 'passkeyFailed',
  last_sign_in_method: 'settingsSignInOnlyOne',
  passkey_limit: 'passkeyLimit',
}

const statusMessages: Partial<Record<number, MessageKey>> = { 409: 'managerConflict', 400: 'managerInvalid', 429: 'savedRateLimited' }

function requestMessage(error: unknown, fallback: MessageKey): MessageKey {
  if (!(error instanceof HostedRequestError)) return fallback
  return (error.code && codeMessages[error.code]) ?? statusMessages[error.status] ?? fallback
}

/**
 * Runs one request at a time for a view and keeps the message to show for its outcome. A denied or expired session goes
 * to `onDenied` with the message for an ended session or a refused action; other failures become the message for their
 * error code, then their status, then `fallback`, which names what failed (a neutral message when the call gives none).
 * `cancel` abandons the request in flight, for a view that moves on to other data; `fail` records a failure a view's own
 * component reported, such as its tutor's.
 */
export function useRequestTask(onDenied?: (error: HostedRequestError) => void) {
  const session = useHostedSession()
  const busy = ref(false)
  const failure = ref<{ status: number; code?: HostedErrorCode } | null>(null)
  const message = ref<MessageKey | null>(null)
  let controller = new AbortController()
  onUnmounted(() => controller.abort())

  function fail(error: unknown, fallback: MessageKey = 'requestFailed') {
    if (error instanceof HostedRequestError) {
      failure.value = { status: error.status, code: error.code }
      if (error.status === 401 || error.status === 403) {
        session.handleDenied(error)
        message.value = error.status === 401 ? 'savedExpired' : 'workspaceActionDenied'
        onDenied?.(error)
        return
      }
    }
    message.value = requestMessage(error, fallback)
  }

  async function run(task: (signal: AbortSignal) => Promise<void>, fallback: MessageKey = 'requestFailed') {
    if (busy.value) return
    const { signal } = controller
    busy.value = true
    message.value = null
    failure.value = null
    try {
      await task(signal)
    } catch (error) {
      if (!signal.aborted) fail(error, fallback)
    } finally {
      if (!signal.aborted) busy.value = false
    }
  }

  function cancel() {
    controller.abort()
    controller = new AbortController()
    busy.value = false
  }

  return { busy, message, failure, run, fail, cancel }
}
