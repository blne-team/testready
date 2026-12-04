/**
 * Every `error` code the application Worker returns in a JSON error body or a tutor stream `error` event. The HTTP status
 * carries the class of failure; the code tells the client which message or recovery applies.
 */
export const hostedErrorCodes = [
  // Requests and sessions
  'invalid_request', 'invalid_origin', 'sign_in_required', 'not_allowed', 'not_found', 'rate_limited',
  'service_unavailable', 'internal_error',
  // Staff workspace
  'management_conflict', 'already_member', 'cannot_delete_account',
  // Practice
  'attempt_not_found', 'attempt_conflict', 'invalid_action',
  // Learning
  'lesson_changed', 'canvas_changed', 'details_changed', 'conversation_changed', 'learning_sources_changed',
  'topic_limit', 'source_limit', 'space_limit', 'canvas_limit', 'session_limit', 'media_unavailable',
  // AI and the tutor
  'ai_unavailable', 'ai_completion_failed', 'invalid_ai_output', 'ai_api_key_required', 'ai_endpoint_unavailable',
  'ai_credential_name_taken', 'ai_profile_name_taken', 'ai_priority_taken', 'ai_provider_auth', 'ai_provider_settings',
  'ai_provider_failed', 'tutor_context_changed', 'tutor_stopped', 'tutor_steer_limit', 'invalid_tutor_image', 'tutor_request_too_large',
  'ai_daily_limit', 'tutor_skill_name_taken', 'tutor_skill_limit',
] as const

export type HostedErrorCode = typeof hostedErrorCodes[number]

