import { bodyLimit } from 'hono/body-limit'
import { findLocale } from '../../../packages/shared/src/locales'
import { tutorRecordingHeader, tutorRecordingLimits } from '../../../packages/shared/src/lesson-media'
import { learningToolLimits } from '../../../packages/shared/src/saas'
import { reauthorize } from '../platform/authorization'
import { badRequest, type RequestContext } from '../platform/http'
import { AiProviderError } from '../ai/model'

export const speechLimit = bodyLimit({ maxSize: tutorRecordingLimits.bytes, onError: c => c.json({ error: 'invalid_request' }, 413) })

export async function transcribeTutorQuestion(c: RequestContext, canAccess: () => Promise<boolean>) {
  const locale = findLocale(c.req.query('locale'))
  const type = c.req.header('Content-Type')?.split(';')[0]?.trim()
  if (!locale || type !== 'audio/wav') return badRequest()
  const { AI, LEARNING_AI_LIMIT } = c.env
  if (!AI || !LEARNING_AI_LIMIT) return c.json({ error: 'ai_unavailable' }, 503)
  const missing = () => c.json({ error: 'not_found' }, 404)
  if (!await canAccess()) return missing()
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  const samples = (bytes.length - 44) / 2
  if (!Number.isSafeInteger(samples) || samples <= 0 || bytes.length > tutorRecordingLimits.bytes ||
      !tutorRecordingHeader(samples).every((value, index) => bytes[index] === value)) return badRequest()
  const { success } = await LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })
  if (!success) return c.json({ error: 'rate_limited' }, 429)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  const result = await AI.run('@cf/openai/whisper-large-v3-turbo', {
    audio: btoa(binary), task: 'transcribe', language: locale.code.split('-')[0], vad_filter: true,
  }).catch(() => { throw new AiProviderError() })
  const access = await reauthorize(c, c.get('operation'))
  if (access.response) return access.response
  if (!await canAccess()) return missing()
  return c.json({ text: result.text?.trim().slice(0, learningToolLimits.queryChars) ?? '' })
}
