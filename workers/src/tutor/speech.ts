import { z } from 'zod'
import { speechLimits } from '@testready/shared'
import { admitMedia, siteMedia, synthesizeSpeech } from '../ai/capabilities'
import { reauthorize } from '../platform/authorization'
import { fail, type RequestContext } from '../platform/http'
import { localeField, parsed, trimmedField } from '../platform/request'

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
