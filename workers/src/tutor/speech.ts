import { z } from 'zod'
import { speechClipDuration, speechClipFormat, speechLimits, tutorLimits, tutorRecordingLimits, type TutorTranscription } from '@testready/shared'
import { admitMedia, siteMedia, synthesizeSpeech, transcribeAudio, transcriptionTokens } from '../ai/capabilities'
import { mediaAllowance } from '../ai/learner-model'
import { reauthorize } from '../platform/authorization'
import { badRequest, fail, requestBodyLimit, type RequestContext } from '../platform/http'
import { localeField, notFound, parsed, parseValue, trimmedField } from '../platform/request'

export const speechLimit = requestBodyLimit(tutorRecordingLimits.bytes)

/**
 * Transcribes a spoken tutor question (the request body, a speech clip of at most `tutorRecordingLimits.durationMs`) in
 * the `?locale=` language, while the learner may ask where it is for (`canAccess`), checked before and again after the
 * provider answers. It counts toward the learner's daily allowance like the rest of their AI use.
 */
export async function transcribeTutorQuestion(c: RequestContext, canAccess: () => Promise<boolean>) {
  const locale = parseValue(localeField, c.req.query('locale'))
  const type = c.req.header('Content-Type')?.split(';')[0]?.trim()
  if (type !== speechClipFormat.type) return badRequest()
  const config = (await siteMedia(c)).transcription
  if (!config) return fail(c, 'ai_unavailable', 503)
  const missing = () => notFound(c)
  if (!await canAccess()) return missing()
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  // `speechLimit` on the route bounds the size; the clip's own pages give its length.
  const duration = speechClipDuration(bytes)
  if (!duration || duration > tutorRecordingLimits.durationMs + speechClipFormat.frameMs) return badRequest()
  const allowance = await mediaAllowance(c.env, c.get('actor').id)
  if (allowance === 'ai_daily_limit') return fail(c, allowance, 429)
  const transcription = await admitMedia(c, config)
  if (!transcription) return fail(c, 'rate_limited', 429)
  const text = await transcribeAudio(transcription, { audio: bytes, locale: locale.code, abortSignal: c.req.raw.signal })
  await allowance.record(transcriptionTokens(duration, text))
  const access = await reauthorize(c, c.get('operation'))
  if (access.response) return access.response
  if (!await canAccess()) return missing()
  return c.json({ text: text.slice(0, tutorLimits.questionChars) } satisfies TutorTranscription)
}

/** Reads tutor text aloud with the site's speech provider. Requires the `ai.speech` operation on the route. */
const speechBody = z.strictObject({ text: trimmedField(speechLimits.textChars), locale: localeField })

export async function speakText(c: RequestContext) {
  const { text, locale } = await parsed(c, speechBody)
  const config = (await siteMedia(c)).speech
  if (!config) return fail(c, 'ai_unavailable', 503)
  const speech = await admitMedia(c, config)
  if (!speech) return fail(c, 'rate_limited', 429)
  const { audio, mediaType } = await synthesizeSpeech(speech, { text, language: locale.code, abortSignal: c.req.raw.signal })
  const access = await reauthorize(c, 'ai.speech')
  if (access.response) return access.response
  return c.body(audio.slice().buffer, 200, { 'Content-Type': mediaType, 'Cache-Control': 'no-store' })
}
