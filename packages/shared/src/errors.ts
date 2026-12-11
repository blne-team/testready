/**
 * Every `error` code the application Worker returns in a JSON error body or a tutor stream `error` event. The HTTP status
 * carries the class of failure; the code tells the client which message or recovery applies.
 */
export const hostedErrorCodes = [
  // Requests and sessions
  'invalid_request', 'invalid_origin', 'sign_in_required', 'not_allowed', 'not_found', 'rate_limited',
  'service_unavailable', 'internal_error',
  // Sign-in: a passkey that does not sign in (unknown, refused or for an account that cannot sign in); a one-time link that
  // is unknown, expired, used or replaced; a passkey the authenticator could not register; the last way an account signs
  // in (a passkey or a linked identity), which cannot be removed; an account at its passkey limit
  'sign_in_failed', 'link_invalid', 'passkey_failed', 'last_sign_in_method', 'passkey_limit',
  // Agents: a consent request or answer that is malformed, expired or already used; too many agents; an MCP request
  // whose agent session ended, in OAuth's own words so the client connects again
  'agent_request_invalid', 'agent_limit', 'invalid_token',
  // Staff workspace
  'management_conflict', 'already_member', 'cannot_delete_account', 'email_taken',
  // A sign-in provider whose issuer another provider of the site has, or whose OpenID Connect metadata could not be read
  'sign_in_provider_taken', 'sign_in_provider_unreachable',
  // Practice; `no_mistakes` when a learner practises mistakes in a set with none left; `exam_changed` when an exam was
  // withdrawn or republished since the learner opened it
  'attempt_not_found', 'attempt_conflict', 'invalid_action', 'no_mistakes', 'exam_changed',
  // Learning
  'lecture_changed', 'canvas_changed', 'details_changed', 'conversation_changed', 'learning_sources_changed',
  'material_limit', 'learning_limit', 'board_limit', 'syllabus_limit', 'image_limit', 'session_limit',
  // AI and the tutor; `tutor_reply_limit` when a tutor run used its steps or its reply's output budget before answering
  'ai_unavailable', 'image_provider_unavailable', 'ai_completion_failed', 'invalid_ai_output', 'ai_api_key_required', 'ai_endpoint_unavailable',
  'ai_credential_name_taken', 'ai_profile_name_taken', 'ai_priority_taken', 'ai_provider_auth', 'ai_provider_settings',
  'ai_provider_failed', 'tutor_context_changed', 'tutor_stopped', 'tutor_steer_limit', 'tutor_reply_limit', 'tutor_request_too_large',
  'ai_daily_limit', 'tutor_skill_name_taken', 'tutor_skill_limit',
  // The speech provider failed while a lecture's narration was prepared, before publishing or on request
  'narration_failed',
] as const

export type HostedErrorCode = typeof hostedErrorCodes[number]

