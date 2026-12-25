import { computed, onUnmounted, ref } from 'vue'
import { assistantLimits } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { useRequestTask, type RequestMessage } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { silenceSpeech } from '@/ui/audio/speechOutput'
import { assistantApi } from '../api'

/** The bit rate speech is recorded at before it becomes a speech clip. */
const recordingBitsPerSecond = 48_000

/** Writes down what someone says, for them to read over: `written` gets the words. Nothing is asked by it. */
export function useDictation(written: (text: string) => void) {
  const [organization, i18n] = [useOrganization(), useI18nStore()]
  const { busy: writing, message: failed, run, cancel } = useRequestTask()
  const refused = ref<RequestMessage | null>(null)
  const phase = ref<'idle' | 'asking' | 'listening'>('idle')
  /** The recording under way; what a newer one replaced is over. */
  let current: { stop: () => void } | undefined

  const offered = computed(() => !!organization.current?.media.includes('transcription') && !!navigator.mediaDevices)

  const writeDown = (recording: Blob) => run(async signal => {
    // The decoder and encoder load the first time someone speaks.
    const { speechClip } = await import('@/ui/audio/speech')
    const clip = await speechClip(recording, assistantLimits.spokenMs)
    if (signal.aborted) return
    const text = clip && (await assistantApi.hear(clip, i18n.locale, signal)).text
    if (signal.aborted) return
    if (text) written(text)
    else refused.value = 'assistantHeardNothing'
  }, 'assistantDictateFailed')

  async function begin() {
    if (phase.value !== 'idle' || writing.value) return
    refused.value = failed.value = null
    phase.value = 'asking'
    const mine = { stop: () => {} }
    current = mine
    // What the page plays would be heard too.
    silenceSpeech()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, channelCount: 1 } })
      const release = () => stream.getTracks().forEach(track => track.stop())
      if (current !== mine) return release()
      const recorder = new MediaRecorder(stream, { audioBitsPerSecond: recordingBitsPerSecond })
      const parts: Blob[] = []
      const timer = setTimeout(() => mine.stop(), assistantLimits.spokenMs)
      recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data) }
      recorder.onstop = () => {
        clearTimeout(timer)
        release()
        if (current !== mine) return
        current = undefined
        phase.value = 'idle'
        void writeDown(new Blob(parts, { type: recorder.mimeType }))
      }
      mine.stop = () => { if (recorder.state === 'recording') recorder.stop() }
      recorder.start()
      phase.value = 'listening'
    } catch (error) {
      if (current !== mine) return
      current = undefined
      phase.value = 'idle'
      refused.value = error instanceof DOMException && error.name === 'NotAllowedError' ? 'assistantMicDenied' : 'assistantDictateFailed'
    }
  }
  /** Ends the recording, which is then written down. */
  const end = () => current?.stop()
  onUnmounted(() => {
    const over = current
    current = undefined
    over?.stop()
    cancel()
  })

  const message = computed(() => refused.value ?? failed.value)
  const busy = computed(() => phase.value !== 'idle' || writing.value)
  return { offered, phase, writing, busy, message, begin, end }
}
