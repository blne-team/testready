/**
 * The one audio format the browser sends for transcription, a learner's spoken question and the clips of an audio or
 * video material alike: Opus in Ogg, mono at `sampleRate`, encoded at `bitrate` in the browser (WebCodecs). Every
 * transcription provider reads it (OpenAI's `ogg`, Google's `audio/ogg`, Fish Audio's Ogg Opus), and it is about a tenth
 * of the size of the same speech as 16-bit PCM WAV. A clip's length may round up to a whole Opus frame of `frameMs`.
 */
export const speechClipFormat = { type: 'audio/ogg', extension: 'ogg', sampleRate: 16_000, bitrate: 24_000, frameMs: 20 } as const

/** Opus counts every clip's samples at 48 kHz, whatever rate it was encoded from (RFC 7845 §4). */
const opusGranuleRate = 48_000

/**
 * The most bytes a speech clip of `durationMs` takes: its bitrate, doubled for Opus's variable rate and Ogg's page
 * headers, with room for the identification and comment headers.
 */
export const speechClipBytes = (durationMs: number) => Math.ceil(speechClipFormat.bitrate / 8 * durationMs / 1000 * 2) + 4096

const capture = [0x4f, 0x67, 0x67, 0x53] // "OggS"
const opusHead = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64] // "OpusHead"
const startsWith = (bytes: Uint8Array, offset: number, pattern: number[]) => pattern.every((byte, index) => bytes[offset + index] === byte)

/**
 * The duration in milliseconds of the speech clip `bytes`: an Ogg stream of whole pages whose first packet is an Opus
 * identification header, from the granule position of its last page less the header's pre-skip (RFC 7845); undefined
 * when the bytes are not such a stream or hold no audio. The Worker reads it to bound a clip before any provider hears it.
 */
export function speechClipDuration(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 0
  let granule = -1n
  while (offset < bytes.length) {
    if (offset + 27 > bytes.length || !startsWith(bytes, offset, capture)) return undefined
    const segments = bytes[offset + 26]!
    const header = 27 + segments
    if (offset + header > bytes.length) return undefined
    let body = 0
    for (let index = 0; index < segments; index++) body += bytes[offset + 27 + index]!
    if (offset === 0 && (body < 19 || offset + header + body > bytes.length || !startsWith(bytes, header, opusHead))) return undefined
    granule = view.getBigInt64(offset + 6, true)
    offset += header + body
  }
  if (offset !== bytes.length || granule < 0n) return undefined
  const preSkip = BigInt(view.getUint16(27 + bytes[26]! + 10, true))
  const samples = granule - preSkip
  return samples > 0n ? Number(samples) * 1000 / opusGranuleRate : undefined
}
