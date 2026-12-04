<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { MicrophoneIcon, StopIcon } from '@heroicons/vue/24/outline'
import { tutorRecordingHeader, tutorRecordingLimits } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ request: (audio: Blob, signal: AbortSignal) => Promise<{ text: string }>; disabled?: boolean }>()
const emit = defineEmits<{ start: []; text: [text: string]; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const phase = ref<'idle' | 'permission' | 'recording' | 'transcribing'>('idle')
const error = ref<MessageKey>()
let controller: AbortController | undefined
let timer: number | undefined
let recorder: MediaRecorder | undefined
let stream: MediaStream | undefined

function release() {
  window.clearTimeout(timer)
  stream?.getTracks().forEach(track => track.stop())
  stream = undefined
  recorder = undefined
}

onUnmounted(() => { controller?.abort(); release() })

async function recordingWav(audio: Blob) {
  const { sampleRate, durationMs } = tutorRecordingLimits
  const decoder = new OfflineAudioContext(1, 1, sampleRate)
  const decoded = await decoder.decodeAudioData(await audio.arrayBuffer())
  const channel = decoded.getChannelData(0)
  const count = Math.min(channel.length, Math.floor(sampleRate * durationMs / 1000))
  const samples = new DataView(new ArrayBuffer(count * 2))
  for (let index = 0; index < count; index++) {
    const value = Math.max(-1, Math.min(1, channel[index]!))
    samples.setInt16(index * 2, value < 0 ? value * 32768 : value * 32767, true)
  }
  return new Blob([tutorRecordingHeader(count), samples], { type: 'audio/wav' })
}

async function finish(audio: Blob, signal: AbortSignal) {
  release()
  if (signal.aborted) return
  phase.value = 'transcribing'
  try {
    const wav = await recordingWav(audio)
    if (signal.aborted) return
    const { text } = await props.request(wav, signal)
    if (signal.aborted) return
    if (text) emit('text', text)
    else error.value = 'tutorVoiceEmpty'
  } catch (cause) {
    if (signal.aborted) return
    if (cause instanceof HostedRequestError && (cause.status === 401 || cause.status === 403)) emit('denied', cause)
    error.value = 'tutorVoiceError'
  } finally {
    if (!signal.aborted) phase.value = 'idle'
  }
}

async function toggle() {
  if (phase.value === 'recording') {
    phase.value = 'transcribing'
    if (recorder?.state === 'recording') recorder.stop()
    return
  }
  if (phase.value !== 'idle') return
  error.value = undefined
  phase.value = 'permission'
  controller = new AbortController()
  const { signal } = controller
  emit('start')
  try {
    const input = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, channelCount: 1 }, video: false })
    if (signal.aborted) { input.getTracks().forEach(track => track.stop()); return }
    stream = input
    const active = new MediaRecorder(input, { audioBitsPerSecond: 48_000 })
    recorder = active
    const parts: Blob[] = []
    active.ondataavailable = ({ data }) => { if (data.size) parts.push(data) }
    active.onstop = () => { if (!signal.aborted) void finish(new Blob(parts, { type: active.mimeType }), signal) }
    active.onerror = () => { controller?.abort(); release(); error.value = 'tutorVoiceError'; phase.value = 'idle' }
    active.start()
    phase.value = 'recording'
    timer = window.setTimeout(() => { if (phase.value === 'recording') void toggle() }, tutorRecordingLimits.durationMs)
  } catch (cause) {
    release()
    if (signal.aborted) return
    error.value = cause instanceof DOMException && cause.name === 'NotAllowedError' ? 'tutorVoiceDenied' : 'tutorVoiceError'
    phase.value = 'idle'
  }
}
</script>

<template>
  <span class="tutor-mic">
    <button type="button" class="tutor-icon" :class="{ 'tutor-mic-recording': phase === 'recording' }" :disabled="disabled || phase === 'permission' || phase === 'transcribing'"
      :aria-pressed="phase === 'recording'" :aria-busy="phase === 'transcribing'"
      :aria-label="i18n.t(phase === 'recording' ? 'tutorVoiceStop' : 'tutorVoiceRecord')" :title="i18n.t(phase === 'recording' ? 'tutorVoiceStop' : 'tutorVoiceRecord')"
      @click="toggle">
      <StopIcon v-if="phase === 'recording'" class="size-5" aria-hidden="true" />
      <MicrophoneIcon v-else class="size-5" :class="{ 'animate-pulse': phase === 'transcribing' }" aria-hidden="true" />
    </button>
    <span v-if="phase === 'transcribing'" class="tutor-mic-note" role="status">{{ i18n.t('tutorVoiceTranscribing') }}</span>
    <span v-else-if="error" class="tutor-mic-note tutor-mic-error" role="alert">{{ i18n.t(error) }}</span>
  </span>
</template>

<style scoped>
.tutor-mic { position: relative; display: inline-flex; }
.tutor-mic-recording { color: rgb(var(--md-error)); }
/* Status sits above the composer so the field keeps its size. */
.tutor-mic-note {
  position: absolute; inset-block-end: calc(100% + .45rem); inset-inline-end: 0; z-index: 1;
  max-inline-size: min(18rem, 70vw); padding: .3rem .55rem; border-radius: .5rem;
  background: rgb(var(--md-surface-container-high)); color: rgb(var(--md-on-surface)); font-size: .75rem; white-space: normal;
  box-shadow: 0 1px 3px rgb(0 0 0 / .15);
}
.tutor-mic-error { color: rgb(var(--md-error)); }
</style>
