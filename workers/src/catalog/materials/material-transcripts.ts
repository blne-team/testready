import { clockText, materialTranscriptBodyBytes, materialTranscriptLimits, materialViewOf, newId, speechClipDuration, speechClipFormat, transcribedView, type MaterialFile, type MaterialTranscript } from '@testready/shared'
import { admitMedia, runMediaQueue, siteMedia, transcribeAudio, transcriptionTokens } from '../../ai/media/capabilities'
import { mediaAllowance } from '../../ai/text/allowance'
import { badRequest, fail, requestBodyLimit, type RequestContext } from '../../platform/web/http'
import { notFound } from '../../platform/web/request'
import { contentLanguage } from '../../platform/languages'

/** The body limit of a transcription round. */
export const transcriptUpload = requestBodyLimit(materialTranscriptBodyBytes, 'transcript_round_too_large')

/**
 * `POST …/material-files/:key/transcript`: transcribes a round of an audio or video `original`, a multipart form of speech
 * clips the browser decoded from it (`clip`, at most `materialTranscriptLimits.roundSegments`, each at most `segmentMs`)
 * with the moment each starts (`start`, in milliseconds), in the language of study content, `concurrency` clips at a time.
 * Answers a section for each clip with words. It stores nothing; the browser saves the sections with the material.
 * Everything that can refuse the round does so before any provider hears it: its size, an original out of reach or not
 * audio or video, no transcription (`ai_unavailable`), the AI burst limit (`rate_limited`), and for a member's `own`
 * material their daily allowance (`ai_daily_limit`), which the round then counts toward.
 */
export async function transcribeOriginal(c: RequestContext, original: () => Promise<MaterialFile | null>, own: boolean) {
  if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== 'multipart/form-data') return badRequest()
  const form = await c.req.raw.formData().catch(badRequest)
  const clips = form.getAll('clip')
  const starts = form.getAll('start').map(value => typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN)
  if (clips.length > materialTranscriptLimits.roundSegments) return fail(c, 'transcript_round_too_large', 413)
  if (!clips.length || clips.length !== starts.length || starts.some((start, index) => !Number.isSafeInteger(start) || start < (starts[index - 1] ?? 0))
    || clips.some(clip => !(clip instanceof File))) return badRequest()
  const audio = await Promise.all((clips as File[]).map(async clip => new Uint8Array(await clip.arrayBuffer())))
  const durations = audio.map(speechClipDuration)
  if (durations.some(duration => duration === undefined)) return badRequest()
  if (durations.some(duration => duration! > materialTranscriptLimits.segmentMs + speechClipFormat.frameMs)) return fail(c, 'transcript_clip_too_long', 400)
  const file = await original()
  if (!file) return notFound(c)
  if (!transcribedView(materialViewOf(file.type) ?? 'text')) return badRequest()
  const setting = (await siteMedia(c)).transcription
  if (!setting) return fail(c, 'ai_unavailable', 503)
  const allowance = own ? await mediaAllowance(c.get('scope')) : null
  if (allowance === 'ai_daily_limit') return fail(c, allowance, 429)
  const transcription = await admitMedia(c, setting)
  if (!transcription) return fail(c, 'rate_limited', 429)
  const locale = (await contentLanguage(c.get('scope'))).code
  const texts: string[] = []
  const failure = await runMediaQueue([...audio.keys()], materialTranscriptLimits.concurrency, async index => {
    texts[index] = (await transcribeAudio(transcription, { audio: audio[index]!, locale, abortSignal: c.req.raw.signal })).trim()
  })
  // What was transcribed was paid for, also in a round that failed.
  await allowance?.record(texts.reduce((sum, text, index) => sum + transcriptionTokens(durations[index]!, text), 0))
  if (failure) throw failure.error
  return c.json({
    sections: starts.flatMap((start, index) => texts[index] ? [{ id: newId(), locator: clockText(start), text: texts[index], format: 'plain' as const, start }] : []),
  } satisfies MaterialTranscript)
}
