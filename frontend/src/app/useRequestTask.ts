import { onUnmounted, ref } from 'vue'
import { materialLimits, type HostedErrorCode } from '@testready/shared'
import { useSession } from './session'
import { HostedRequestError, type HostedErrorDetails } from './http'
import { StoredAnimationError } from '@/ui/animation'
import { StoredImageError } from '@/ui/image'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore, type NamedMessage } from '@/i18n/store'

/** What a view shows for a request's outcome: a message, or one with the values it names, such as a quota and its use. */
export type RequestMessage = TextKey | NamedMessage

/** The codes only an agent's MCP requests receive, which no page shows. */
type AgentErrorCode = 'invalid_token' | 'agent_request_too_large' | 'agent_file_too_large' | 'agents_paused' | 'lesson_view_unavailable' | 'lesson_view_failed'

/**
 * A message of an error code: a message, or one made from the details the error carries, such as the limit it names, and
 * its status.
 */
type CodeMessage = TextKey | ((details: HostedErrorDetails, i18n: ReturnType<typeof useI18nStore>, status?: number) => RequestMessage)

/*
 * The messages of codes whose body names what was refused; the Worker sends those details with every such code (see
 * `packages/shared/src/errors.ts`).
 */

/** A message naming the largest size a request or file may have (`maxBytes`). */
const sizeMessage = (key: TextKey): CodeMessage => ({ maxBytes }, i18n) => ({ key, named: { size: i18n.formatFileSize(maxBytes!) } })

/** A message listing what a lesson save named (`images`, `ids` or `pages`). */
const listMessage = (key: TextKey, field: 'media' | 'ids' | 'pages'): CodeMessage => (details, i18n) =>
  ({ key, named: { [field]: i18n.formatList(details[field]!, 'conjunction') } })

/** A quota the request would have gone past, with the quota and how much is used, in bytes for storage. */
const quotaMessage = (key: TextKey, bytes: boolean): CodeMessage => ({ limit, used }, i18n) => {
  const format = (value: number) => bytes ? i18n.formatFileSize(value) : i18n.n(value)
  return { key, named: { limit: format(limit!), used: format(used!) } }
}

/**
 * The message of every error code a page can receive. Null leaves it to the status: a denied or ended session, which
 * `useRequestTask` handles, or what the failed call names (its fallback), such as a record that is not found.
 */
const codeMessages: Record<Exclude<HostedErrorCode, AgentErrorCode>, CodeMessage | null> = {
  invalid_request: (_details, _i18n, status) => status === 413 ? 'requestTooLarge' : 'requestInvalid',
  invalid_origin: null,
  sign_in_required: null,
  not_allowed: null,
  not_found: null,
  rate_limited: 'requestRateLimited',
  service_unavailable: 'requestServiceUnavailable',
  internal_error: null,
  sign_in_failed: 'signInRejected',
  link_invalid: 'joinLinkInvalid',
  passkey_failed: 'passkeyFailed',
  last_sign_in_method: 'settingsSignInOnlyOne',
  passkey_limit: 'passkeyLimit',
  agent_request_invalid: 'agentConnectInvalid',
  agent_limit: 'agentConnectLimit',
  management_conflict: 'requestConflict',
  already_member: 'managerAlreadyMember',
  requests_full: 'askFull',
  email_taken: 'managerEmailTaken',
  slug_taken: 'organizationSlugTaken',
  last_owner: 'organizationLastOwner',
  operator_required: 'memberOperatorRequired',
  name_taken: 'nameTaken',
  role_in_use: 'roleInUse',
  role_does_not_fit: 'roleDoesNotFit',
  source_unavailable: 'sourceUnavailable',
  not_ready: 'notReady',
  sign_in_provider_taken: 'siteSignInProviderTaken',
  sign_in_provider_unreachable: 'siteSignInProviderUnreachable',
  attempt_not_found: 'savedMissing',
  attempt_conflict: 'savedConflict',
  invalid_action: 'practiceInvalidAction',
  no_mistakes: 'practiceNoMistakes',
  mistake_board_too_large: 'mistakeBoardTooLarge',
  exam_changed: 'examChanged',
  feedback_limit: 'lectureFeedbackLimit',
  lecture_changed: 'lectureChanged',
  answer_limit: 'lessonAnswerLimit',
  board_changed: 'boardConflict',
  board_save_too_large: 'boardSaveTooLarge',
  plot_expressions_too_long: 'plotExpressionsTooLong',
  details_changed: 'boardDetailsChanged',
  syllabus_limit: 'syllabusLimit',
  file_storage_limit: quotaMessage('fileQuotaFull', true),
  text_storage_limit: quotaMessage('textQuotaFull', true),
  learning_limit: quotaMessage('learningQuotaFull', false),
  board_limit: quotaMessage('boardQuotaFull', false),
  answer_too_long: 'answerTooLong',
  lesson_media_unknown: listMessage('lessonMediaUnknown', 'media'),
  lesson_id_taken: listMessage('lessonIdTaken', 'ids'),
  lesson_page_unknown: listMessage('lessonPageUnknown', 'pages'),
  lesson_too_large: sizeMessage('lessonPageTooLarge'),
  conversation_changed: 'tutorConversationChanged',
  conversation_full: 'workspaceTutorFull',
  conversation_limit: 'tutorConversationLimit',
  ai_unavailable: 'workspaceAiUnavailable',
  image_provider_unavailable: 'requestImageProviderUnavailable',
  ai_completion_failed: 'workspaceAiCompletionFailed',
  invalid_ai_output: 'workspaceAiInvalid',
  ai_endpoint_mismatch: 'workspaceAiEndpointMismatch',
  ai_endpoint_unavailable: 'workspaceAiEndpointUnavailable',
  ai_credential_name_taken: 'workspaceAiKeyNameTaken',
  ai_credential_in_use: 'workspaceAiKeyInUse',
  ai_profile_name_taken: 'workspaceAiProfileNameTaken',
  ai_profile_in_use: 'workspaceAiProfileInUse',
  ai_provider_auth: 'workspaceAiProviderAuth',
  ai_provider_settings: 'workspaceAiProviderSettings',
  ai_provider_failed: 'workspaceAiProviderError',
  tutor_context_changed: 'tutorContextChanged',
  tutor_stopped: 'workspaceTutorStopped',
  tutor_steer_limit: 'workspaceTutorSteerLimit',
  tutor_reply_limit: 'tutorReplyLimit',
  tutor_request_too_large: 'workspaceTutorImageInvalid',
  ai_daily_limit: 'tutorDailyLimit',
  tutor_skill_name_taken: 'tutorSkillNameTaken',
  tutor_skill_limit: 'tutorSkillLimit',
  narration_failed: 'lectureNarrationFailed',
  stored_file_conflict: 'storedFileConflict',
  file_too_large: sizeMessage('fileLargerThan'),
  practice_set_batch_too_large: 'practiceSetQuestionTooLarge',
  material_title_too_long: 'materialTitleTooLong',
  material_edition_too_long: 'materialEditionTooLong',
  material_locator_too_long: 'materialLocatorTooLong',
  material_file_name_too_long: () => ({ key: 'materialFileNameLong', count: materialLimits.fileName }),
  material_section_too_long: 'materialSectionsTooLarge',
  material_batch_too_large: 'materialSectionsTooLarge',
  material_save_changed: 'materialSaveChanged',
  transcript_round_too_large: 'materialTranscriptRefused',
  transcript_clip_too_long: 'materialTranscriptRefused',
}

/** Messages for a failure without an error code of its own, by its status. */
const statusMessages: Partial<Record<number, TextKey>> = { 409: 'requestConflict', 400: 'requestInvalid', 413: 'requestTooLarge', 429: 'requestRateLimited' }

/** Messages for an image the browser could not prepare for storing (`storedImage`). */
const storedImageMessages: Record<StoredImageError['reason'], TextKey> = { unreadable: 'imageUnreadable', too_large: 'imageTooLarge' }

/**
 * The message of error `code` with the `details` its body named, such as a quota's limit and use; undefined for a code
 * whose message is the status's or the failed call's. A schema's refusal of a value past a named limit (`refusedAs`) is
 * said with its code's message too.
 */
export function codeMessage(code: string, details: HostedErrorDetails = {}, status?: number): RequestMessage | undefined {
  const message = Object.hasOwn(codeMessages, code) ? codeMessages[code as keyof typeof codeMessages] : null
  return typeof message === 'function' ? message(details, useI18nStore(), status) : message ?? undefined
}

/**
 * The message for a failed request: an image that could not be prepared, the message of the error's code with the details
 * it names, the message of its status, else `fallback`, which names what failed.
 */
export function requestMessage(error: unknown, fallback: TextKey): RequestMessage {
  if (error instanceof StoredImageError) return storedImageMessages[error.reason]
  if (error instanceof StoredAnimationError) return 'lessonAnimationInvalid'
  if (!(error instanceof HostedRequestError)) return fallback
  return (error.code && codeMessage(error.code, error.details, error.status)) || statusMessages[error.status] || fallback
}

/** `requestMessage`, and that a session ended or an action was refused. */
export function failureMessage(error: unknown, fallback: TextKey): RequestMessage {
  const status = error instanceof HostedRequestError ? error.status : 0
  return status === 401 ? 'savedExpired' : status === 403 ? 'workspaceActionDenied' : requestMessage(error, fallback)
}

/**
 * Runs one request at a time for a view and keeps the message to show for its outcome. A denied or expired session goes
 * to `onDenied` with the message for an ended session or a refused action; other failures become the message for their
 * error code, then their status, then `fallback`, which names what failed (a neutral message when the call gives none).
 * `cancel` abandons the request in flight, for a view that moves on to other data; `fail` records a failure a view's own
 * component reported, such as its tutor's.
 */
export function useRequestTask(onDenied?: (error: HostedRequestError) => void) {
  const session = useSession()
  const busy = ref(false)
  const failure = ref<{ status: number; code?: HostedErrorCode } | null>(null)
  const message = ref<RequestMessage | null>(null)
  let controller = new AbortController()
  onUnmounted(() => controller.abort())

  function fail(error: unknown, fallback: TextKey = 'requestFailed') {
    if (error instanceof HostedRequestError) {
      failure.value = { status: error.status, code: error.code }
      if (error.status === 401 || error.status === 403) {
        session.handleDenied(error)
        message.value = failureMessage(error, fallback)
        onDenied?.(error)
        return
      }
    }
    message.value = requestMessage(error, fallback)
  }

  async function run(task: (signal: AbortSignal) => Promise<void>, fallback: TextKey = 'requestFailed') {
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
