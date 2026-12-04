import { findLocale, learningToolLimits, speechLimits, tutorRecordingFormat, tutorRecordingHeader, tutorRecordingLimits } from '@testready/shared'
import { synthesizeSpeech, transcribeAudio } from '../ai/capabilities'
import { reauthorize } from '../platform/authorization'
import { badRequest, fields, payload, requestBodyLimit, type RequestContext } from '../platform/http'

export const speechLimit = requestBodyLimit(tutorRecordingLimits.bytes)

export async function transcribeTutorQuestion(c: RequestContext, canAccess: () => Promise<boolean>) {
  const locale = findLocale(c.req.query('locale'))
  const type = c.req.header('Content-Type')?.split(';')[0]?.trim()
  if (!locale || type !== 'audio/wav') return badRequest()
  const { LEARNING_AI_LIMIT } = c.env
  const config = c.get('aiMedia').transcription
  if (!LEARNING_AI_LIMIT || !config) return c.json({ error: 'ai_unavailable' }, 503)
  const missing = () => c.json({ error: 'not_found' }, 404)
  if (!await canAccess()) return missing()
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  const samples = (bytes.length - tutorRecordingFormat.headerBytes) / tutorRecordingFormat.bytesPerSample
  if (!Number.isSafeInteger(samples) || samples <= 0 || bytes.length > tutorRecordingLimits.bytes ||
      !tutorRecordingHeader(samples).every((value, index) => bytes[index] === value)) return badRequest()
  const { success } = await LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })
  if (!success) return c.json({ error: 'rate_limited' }, 429)
  const text = await transcribeAudio(config, { audio: bytes, language: locale.code.split('-')[0], abortSignal: c.req.raw.signal })
  const access = await reauthorize(c, c.get('operation'))
  if (access.response) return access.response
  if (!await canAccess()) return missing()
  return c.json({ text: text.slice(0, learningToolLimits.queryChars) })
}

/** Reads tutor text aloud with the deployment's speech provider. Requires the `ai.speech` operation on the route. */
export async function speakText(c: RequestContext) {
  const { text, locale: localeCode, ...extra } = fields(await payload(c))
  const locale = findLocale(localeCode)
  if (!locale || Object.keys(extra).length || typeof text !== 'string' || !text.trim() || text.length > speechLimits.textChars) return badRequest()
  const { LEARNING_AI_LIMIT } = c.env
  const config = c.get('aiMedia').speech
  if (!LEARNING_AI_LIMIT || !config) return c.json({ error: 'ai_unavailable' }, 503)
  const { success } = await LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })
  if (!success) return c.json({ error: 'rate_limited' }, 429)
  const { audio, mediaType } = await synthesizeSpeech(config, { text: text.trim(), language: locale.code, abortSignal: c.req.raw.signal })
  const access = await reauthorize(c, 'ai.speech')
  if (access.response) return access.response
  return c.body(audio.slice().buffer, 200, { 'Content-Type': mediaType, 'Cache-Control': 'no-store' })
}
