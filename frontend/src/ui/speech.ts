import {
  ALL_FORMATS, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, Input, OggOutputFormat, Output, Quality, type AudioSample,
} from 'mediabunny'
import { materialTranscriptLimits, speechClipFormat } from '@testready/shared'

/**
 * Speech for transcription, decoded and encoded in the browser into the one format every provider reads, a speech clip
 * (`speech-clip.ts`): a learner's spoken question, and the clips of an audio or video material. Mediabunny reads the file
 * as a stream, a few decoded samples at a time (WebCodecs), resamples them to mono at the clip's rate, encodes Opus and
 * writes the Ogg pages, so a recording of any length takes the memory of one clip and the cut window, never the whole.
 */

/** The frame of `sample` at `time` seconds, within the sample. */
const frameAt = (sample: AudioSample, time: number) =>
  Math.min(sample.numberOfFrames, Math.max(0, Math.round((time - sample.timestamp) * sample.sampleRate)))

/**
 * The decoded audio of `file` (any audio, or the primary audio track of any video, mediabunny reads) from its moment 0
 * to `endMs`, the samples that cross either end trimmed to it.
 */
async function* decodedAudio(file: Blob, endMs = Number.POSITIVE_INFINITY): AsyncGenerator<AudioSample> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const end = endMs / 1000
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !await track.canDecode()) throw new Error('No audio the browser decodes')
    for await (const sample of new AudioSampleSink(track).samples(0, end)) {
      const from = frameAt(sample, 0)
      const to = frameAt(sample, end)
      if (from === 0 && to === sample.numberOfFrames) yield sample
      else {
        if (to > from) yield sample.trim(from, to)
        sample.close()
      }
    }
  } finally {
    input.dispose()
  }
}

/** A speech clip being written: each sample added at its moment in the clip, then the clip's Ogg Opus bytes. */
async function clipWriter() {
  const target = new BufferTarget()
  const output = new Output({ format: new OggOutputFormat(), target })
  const source = new AudioSampleSource({
    codec: 'opus', quality: new Quality({ bitrate: speechClipFormat.bitrate }),
    transform: { sampleRate: speechClipFormat.sampleRate, numberOfChannels: 1 },
  })
  output.addAudioTrack(source)
  await output.start()
  let empty = true
  return {
    /** Adds `sample` at its moment less `start`, the clip's own start in the recording, in seconds; closes it. */
    async add(sample: AudioSample, start: number) {
      try {
        sample.setTimestamp(Math.max(0, sample.timestamp - start))
        await source.add(sample)
        empty = false
      } finally {
        sample.close()
      }
    },
    /** The clip, or undefined when no sound was added. */
    async finish() {
      if (empty) {
        await output.cancel()
        return undefined
      }
      await output.finalize()
      return new Blob([target.buffer!], { type: speechClipFormat.type })
    },
  }
}

/** The first `ms` of `audio` (any audio or video the browser plays) as one speech clip, or undefined when it has no sound. */
export async function speechClip(audio: Blob, ms: number) {
  const writer = await clipWriter()
  for await (const sample of decodedAudio(audio, ms)) await writer.add(sample, 0)
  return writer.finish()
}

/**
 * Where the quietest `materialTranscriptLimits.cutFrameMs` of `held` between `from` and `to` seconds is centred, its
 * energy summed over every channel: a pause, where a clip can end mid-recording; `to` when no whole frame fits.
 */
function quietestPoint(held: AudioSample[], from: number, to: number) {
  const frame = materialTranscriptLimits.cutFrameMs / 1000
  const energy = new Float64Array(Math.floor((to - from) / frame))
  for (const sample of held) {
    const plane = new Float32Array(sample.numberOfFrames)
    const offset = (sample.timestamp - from) * sample.sampleRate
    const frameLength = frame * sample.sampleRate
    for (let channel = 0; channel < sample.numberOfChannels; channel++) {
      sample.copyTo(plane, { planeIndex: channel, format: 'f32-planar' })
      for (let index = 0; index < plane.length; index++) {
        const at = Math.floor((offset + index) / frameLength)
        if (at >= 0 && at < energy.length) energy[at]! += plane[index]! * plane[index]!
      }
    }
  }
  let quietest = -1
  energy.forEach((value, index) => { if (quietest < 0 || value < energy[quietest]!) quietest = index })
  return quietest < 0 ? to : from + (quietest + 0.5) * frame
}

/**
 * The speech of an audio or video file as its transcript's clips (`materialTranscriptLimits`), decoded and encoded as they
 * are needed: at most `segmentMs`, ending at the quietest moment of its last `cutWindowMs`, with the moment it starts, in
 * milliseconds. A recording of any length the browser decodes; what it holds at once is one clip and its cut window.
 */
export async function* speechSegments(file: Blob): AsyncGenerator<{ clip: Blob; start: number }> {
  const segment = materialTranscriptLimits.segmentMs / 1000
  const window = materialTranscriptLimits.cutWindowMs / 1000
  let start = 0
  let writer = await clipWriter()
  /** The samples of the cut window, held until the segment's end decides where the clip ends. */
  let held: AudioSample[] = []
  const end = (sample: AudioSample) => sample.timestamp + sample.duration
  for await (const sample of decodedAudio(file)) {
    if (end(sample) <= start + segment - window) {
      await writer.add(sample, start)
      continue
    }
    held.push(sample)
    if (end(sample) < start + segment) continue
    const cut = quietestPoint(held, start + segment - window, start + segment)
    const rest: AudioSample[] = []
    for (const part of held) {
      const at = frameAt(part, cut)
      if (at > 0) await writer.add(at < part.numberOfFrames ? part.trim(0, at) : part.clone(), start)
      if (at < part.numberOfFrames) rest.push(part.trim(at))
      part.close()
    }
    const clip = await writer.finish()
    if (clip) yield { clip, start: Math.round(start * 1000) }
    start = cut
    writer = await clipWriter()
    held = []
    for (const part of rest) await writer.add(part, start)
  }
  for (const part of held) await writer.add(part, start)
  const clip = await writer.finish()
  if (clip) yield { clip, start: Math.round(start * 1000) }
}
