import { hasPermission, type HostedAccount, type Locale } from '@testready/shared'
import { hostedBinary } from '@/app/http'

export function canReadAloud(account: HostedAccount | null | undefined) {
  return !!account && account.aiCapabilities.includes('speech') && hasPermission(account, 'speech.use')
}

export function requestSpeech(text: string, locale: Locale, signal: AbortSignal) {
  return hostedBinary('/tools/speech', signal, { text, locale })
}

/** Decodes the authorized response in memory. Web Audio needs no media URL. */
export function createSpeechPlayback() {
  const context = new AudioContext()
  void context.resume().catch(() => {})
  let source: AudioBufferSourceNode | undefined
  let beganAt = 0
  let offset = 0

  function position() {
    return source ? Math.min(source.buffer!.duration, context.currentTime - beganAt) : offset
  }

  function pause() {
    const current = source
    if (!current) return
    offset = position()
    source = undefined
    current.stop()
    current.disconnect()
  }

  return {
    position,
    pause,
    decode: async (blob: Blob) => context.decodeAudioData(await blob.arrayBuffer()),
    play(buffer: AudioBuffer, seconds: number, ended: () => void) {
      if (context.state !== 'running') return false
      pause()
      const current = context.createBufferSource()
      current.buffer = buffer
      current.connect(context.destination)
      current.onended = () => {
        if (source !== current) return
        source = undefined
        offset = buffer.duration
        current.disconnect()
        ended()
      }
      offset = Math.min(seconds, buffer.duration)
      beganAt = context.currentTime - offset
      source = current
      current.start(0, offset)
      return true
    },
    close() {
      pause()
      void context.close().catch(() => {})
    },
  }
}
