/**
 * 16-bit mono PCM WAV with the canonical 44-byte header: what speech a provider answers as raw PCM (Google's) is wrapped
 * in, so every narration clip and read-aloud reply is a file the browser plays.
 */
const wavFormat = { headerBytes: 44, bytesPerSample: 2 } as const

/** The header of a WAV file of `samples` samples at `sampleRate`. */
export function wavHeader(samples: number, sampleRate: number) {
  const { headerBytes, bytesPerSample } = wavFormat
  const dataBytes = samples * bytesPerSample
  const header = new Uint8Array(headerBytes)
  header.set(new TextEncoder().encode('RIFF'), 0)
  header.set(new TextEncoder().encode('WAVEfmt '), 8)
  header.set(new TextEncoder().encode('data'), 36)
  const view = new DataView(header.buffer)
  view.setUint32(4, headerBytes - 8 + dataBytes, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, bytesPerSample * 8, true)
  view.setUint32(40, dataBytes, true)
  return header
}
