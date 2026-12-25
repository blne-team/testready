import { assistantLimits as limits, findLocale, speechClipDuration, speechClipFormat, type AssistantSpeech } from '@testready/shared'
import { lostAccess } from '../../access/routes'
import { mediaAllowance } from '../../ai/text/allowance'
import { admitMedia, siteMedia, transcribeAudio, transcriptionTokens } from '../../ai/media/capabilities'
import { badRequest, fail, type RequestContext } from '../../platform/web/http'

/**
 * Writes down a question someone said, a speech clip (`speech-clip.ts`) in the language of the page (`locale`), for them to
 * read over before they ask it. It counts toward their allowance, and the clip is kept nowhere.
 */
export async function writeDown(c: RequestContext) {
  if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== speechClipFormat.type) return badRequest()
  const locale = findLocale(c.req.query('locale') ?? '') ?? badRequest()
  const audio = new Uint8Array(await c.req.arrayBuffer())
  const duration = speechClipDuration(audio)
  if (duration === undefined || duration > limits.spokenMs + speechClipFormat.frameMs) return badRequest()
  const setting = (await siteMedia(c)).transcription
  if (!setting) return fail(c, 'ai_unavailable', 503)
  const allowance = await mediaAllowance(c.get('scope'))
  if (allowance === 'ai_daily_limit') return fail(c, allowance, 429)
  const transcription = await admitMedia(c, setting)
  if (!transcription) return fail(c, 'rate_limited', 429)
  const text = (await transcribeAudio(transcription, { audio, locale: locale.code, abortSignal: c.req.raw.signal })).trim()
  await allowance.record(transcriptionTokens(duration, text))
  return await lostAccess(c) ?? c.json({ text } satisfies AssistantSpeech)
}
