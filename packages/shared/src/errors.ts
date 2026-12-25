/**
 * Every `error` code the Workers return in a JSON error body or a tutor stream `error` event. The HTTP status carries the
 * class of failure; the code tells the client which message or recovery applies. The Worker answers errors only through
 * its typed `fail` and `errorBody`, so the type checks each code it sends; `tests/hostedErrorCodes.test.ts` checks that
 * the list keeps no code the Worker no longer sends.
 * @internal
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
  // whose agent session ended, in OAuth's own words so the client connects again; an MCP request, or a file sent inline
  // in one, past its bound (`agentRequestLimits`, with `maxBytes`); a picture of a lesson the site has no browser to take, or
  // whose browser could not take it; `agents_paused` while their person has a timed exam running
  'agent_request_invalid', 'agent_limit', 'invalid_token', 'agent_request_too_large', 'agent_file_too_large', 'agents_paused',
  'lesson_view_unavailable', 'lesson_view_failed',
  // Staff workspace: a record that moved on since the page read it, answered with it as it is now (`current`); something a save names that is
  // not there or not theirs to use; a draft that cannot go live yet, with each `problem` to fix (`Problem`)
  // `content_in_use` when something to delete was published once, or something else still needs it
  'management_conflict', 'source_unavailable', 'not_ready', 'content_in_use', 'already_member', 'email_taken', 'requests_full',
  // Organizations: an address another organization has; the last owner of an organization, who stays until someone else is one;
  // a recovery only an operator of the platform may do
  'slug_taken', 'last_owner', 'operator_required',
  // A name another group or role of the organization has; a role someone still holds, which cannot be deleted; a role that does nothing where it is given
  'name_taken', 'role_in_use', 'role_does_not_fit',
  // A sign-in provider whose issuer another provider of the site has, or whose OpenID Connect metadata could not be read
  'sign_in_provider_taken', 'sign_in_provider_unreachable',
  // Practice; `no_mistakes` when a learner practises their mistakes with none open; `exam_changed` when an exam was
  // withdrawn or republished since the learner opened it
  'attempt_conflict', 'invalid_action', 'no_mistakes', 'exam_changed',
  // Learning; `answer_limit` when a learner gave a question stop as many answers as one revision of a lesson takes;
  // `plot_expressions_too_long` when the plot expressions of one save or one lesson page exceed
  // `plotLimits.saveExpressionChars`; `feedback_limit` when an account sent its day's lecture feedback
  // (`lectureFeedbackLimits.perDay`)
  'feedback_limit', 'lecture_changed', 'answer_limit', 'plot_expressions_too_long',
  'syllabus_limit',
  // An account's quotas (`LearnerQuotas`), each answered with the quota (`limit`) and how much is used (`used`, `QuotaUse`):
  // its stored files and its stored text in bytes, its own learnings; and a written answer
  // longer than the account's model grades
  'file_storage_limit', 'text_storage_limit', 'learning_limit', 'answer_too_long',
  // A lesson save that shows a file the lecture does not hold for an object of its kind (`media`), repeats an id within the
  // lesson (`ids`), or orders a page it neither writes nor has (`pages`); one larger than a lesson save's body (`maxBytes`,
  // `requestBodyLimits.lesson`)
  'lesson_media_unknown', 'lesson_id_taken', 'lesson_page_unknown', 'lesson_too_large',
  // Conversations with the assistant: a question that does not follow the last turn, or a retried submission that differs from the
  // recorded one; a conversation at its turn limit; an account at its conversation limit
  'conversation_changed', 'conversation_full', 'conversation_limit',
  // The assistant: while the person has a timed exam running, while it answers them already, once they stop it, and when
  // all it had to say gave away a question they have yet to answer
  'assistant_paused', 'assistant_busy', 'assistant_stopped', 'assistant_gave_away',
  // AI and the tutor; `ai_credential_in_use` when a key to delete is still named by a profile or media capability, and
  // `ai_profile_in_use` when a profile to delete is the site default or assigned to a group; `ai_provider_slow` when a provider did not
  // begin to answer in the profile's time, and `ai_model_unavailable` when it has no such model for the key's account; `ai_no_pictures` when someone
  // shows a picture to a model that reads none; `tutor_reply_limit` when
  // a run used its steps or its reply's output budget before answering
  'ai_unavailable', 'image_provider_unavailable', 'ai_completion_failed', 'ai_endpoint_unavailable', 'ai_endpoint_mismatch',
  'ai_credential_name_taken', 'ai_credential_in_use', 'ai_profile_name_taken', 'ai_profile_in_use', 'ai_provider_auth', 'ai_provider_settings',
  'ai_provider_failed', 'ai_provider_slow', 'ai_model_unavailable', 'ai_no_pictures', 'tutor_reply_limit',
  'ai_daily_limit', 'tutor_skill_name_taken', 'tutor_skill_limit',
  // A lecture's narration could not be prepared: the speech provider failed, or a clip could not be claimed yet
  'narration_failed',
  // A stored file's key already holds other bytes, as a file never changes under its key; a file larger than the site's
  // upload limit for it (`maxBytes`: `wholeUploadBytes` for a file uploaded in one request, the upload limit for one in parts)
  'stored_file_conflict', 'file_too_large',
  // A practice set save request larger than one batch (`practiceSetLimits.batchBytes`, with `maxBytes`) or of more
  // questions (`batchQuestions`)
  'practice_set_batch_too_large',
  // A material's details past their limits (`materialLimits`); a section longer than one batch of text, or a batch past
  // its limits (`materialSectionLimits`); a batch
  // of a material's save that a newer save replaced, or that does not follow the sections written so far; a
  // transcription round of more clips than one takes, or a clip longer than a segment (`materialTranscriptLimits`)
  'material_title_too_long', 'material_edition_too_long', 'material_locator_too_long', 'material_file_name_too_long',
  'material_section_too_long', 'material_batch_too_large', 'material_save_changed',
  'transcript_round_too_large', 'transcript_clip_too_long',
] as const

export type HostedErrorCode = typeof hostedErrorCodes[number]

/**
 * The options of a schema's refinement that refuse a value past a limit of the contract with the error `code` naming it
 * (such as `material_locator_too_long`), rather than `invalid_request`: the Worker answers it with 400 and the code.
 */
export const refusedAs = (code: HostedErrorCode) => ({ params: { limit: code }, abort: true }) as const
