import { z } from 'zod'
import { learningToolLimits, speechLimits, tutorRecordingFormat, tutorRecordingHeader, tutorRecordingLimits } from '@testready/shared'
import { synthesizeSpeech, transcribeAudio } from '../ai/capabilities'
import { reauthorize } from '../platform/authorization'
import { badRequest, requestBodyLimit, type RequestContext } from '../platform/http'
import { localeField, notFound, parsed, parseValue, trimmedField } from '../platform/request'

export const speechLimit = requestBodyLimit(tutorRecordingLimits.bytes)

export async function transcribeTutorQuestion(c: RequestContext, canAccess: () => Promise<boolean>) {
  const locale = parseValue(localeField, c.req.query('locale'))
  const type = c.req.header('Content-Type')?.split(';')[0]?.trim()
  if (type !== 'audio/wav') return badRequest()
  const config = c.get('aiMedia').transcription
  if (!config) return c.json({ error: 'ai_unavailable' }, 503)
  const missing = () => notFound(c)
  if (!await canAccess()) return missing()
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  const samples = (bytes.length - tutorRecordingFormat.headerBytes) / tutorRecordingFormat.bytesPerSample
  // `speechLimit` on the route bounds the size; the header must describe exactly the samples that follow it.
  if (!Number.isSafeInteger(samples) || samples <= 0 || !tutorRecordingHeader(samples).every((value, index) => bytes[index] === value)) return badRequest()
  const { success } = await c.env.LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })
  if (!success) return c.json({ error: 'rate_limited' }, 429)
  const text = await transcribeAudio(config, { audio: bytes, language: locale.code.split('-')[0], abortSignal: c.req.raw.signal })
  const access = await reauthorize(c, c.get('operation'))
  if (access.response) return access.response
  if (!await canAccess()) return missing()
  return c.json({ text: text.slice(0, learningToolLimits.queryChars) })
}

/** Reads tutor text aloud with the deployment's speech provider. Requires the `ai.speech` operation on the route. */
const speechBody = z.strictObject({ text: trimmedField(speechLimits.textChars), locale: localeField })

export async function speakText(c: RequestContext) {
  const { text, locale } = await parsed(c, speechBody)
  const config = c.get('aiMedia').speech
  if (!config) return c.json({ error: 'ai_unavailable' }, 503)
  const { success } = await c.env.LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })
  if (!success) return c.json({ error: 'rate_limited' }, 429)
  const { audio, mediaType } = await synthesizeSpeech(config, { text, language: locale.code, abortSignal: c.req.raw.signal })
  const access = await reauthorize(c, 'ai.speech')
  if (access.response) return access.response
  return c.body(audio.slice().buffer, 200, { 'Content-Type': mediaType, 'Cache-Control': 'no-store' })
}
