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
  function stop() {
    const current = source
    if (!current) return
    source = undefined
    current.stop()
    current.disconnect()
  }

  return {
    decode: async (blob: Blob) => context.decodeAudioData(await blob.arrayBuffer()),
    play(buffer: AudioBuffer, ended: () => void) {
      if (context.state !== 'running') return false
      stop()
      const current = context.createBufferSource()
      current.buffer = buffer
      current.connect(context.destination)
      current.onended = () => {
        if (source !== current) return
        source = undefined
        current.disconnect()
        ended()
      }
      source = current
      current.start()
      return true
    },
    close() {
      stop()
      void context.close().catch(() => {})
    },
  }
}
