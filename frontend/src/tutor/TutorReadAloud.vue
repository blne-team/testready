<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { SpeakerWaveIcon, StopIcon } from '@heroicons/vue/24/outline'
import { hasPermission, speechLimits } from '@testready/shared'
import { HostedRequestError, hostedBinary } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ text: string }>()
const emit = defineEmits<{ start: [] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const available = computed(() => {
  const account = session.account
  return !!account && account.aiCapabilities.includes('speech') && hasPermission(account, 'speech.use')
})
const state = ref<'idle' | 'loading' | 'playing'>('idle')
const failed = ref<'unavailable' | 'error'>()
let request: AbortController | undefined
let player: HTMLAudioElement | undefined
let source: string | undefined

/** Markdown and citation markers are for reading, not listening. */
function spokenText(markdown: string) {
  return markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\d+\]|[`*_#>|~]+/g, '').replace(/\s+/g, ' ').trim().slice(0, speechLimits.textChars)
}

function stop() {
  request?.abort()
  request = undefined
  player?.pause()
  player = undefined
  if (source) URL.revokeObjectURL(source)
  source = undefined
  state.value = 'idle'
}

async function toggle() {
  if (state.value !== 'idle') { stop(); return }
  const text = spokenText(props.text)
  if (!text) return
  failed.value = undefined
  state.value = 'loading'
  const controller = request = new AbortController()
  try {
    const audio = await hostedBinary('/tools/speech', controller.signal, { text, locale: i18n.locale })
    if (controller.signal.aborted) return
    source = URL.createObjectURL(audio)
    player = new Audio(source)
    player.onended = stop
    emit('start')
    state.value = 'playing'
    await player.play()
  } catch (error) {
    if (controller.signal.aborted) return
    stop()
    failed.value = error instanceof HostedRequestError && error.status === 503 ? 'unavailable' : 'error'
  }
}

onUnmounted(stop)
</script>

<template>
  <div v-if="available && text">
    <button type="button" class="btn-text inline-flex items-center gap-1.5" :aria-pressed="state !== 'idle'" :aria-busy="state === 'loading'" @click="toggle">
      <StopIcon v-if="state !== 'idle'" class="size-4" aria-hidden="true" />
      <SpeakerWaveIcon v-else class="size-4" aria-hidden="true" />
      {{ i18n.t(state === 'idle' ? 'tutorVoiceRead' : 'tutorVoiceStopReading') }}
    </button>
    <p v-if="failed" class="text-xs text-[rgb(var(--md-error))]" role="alert">
      {{ i18n.t(failed === 'unavailable' ? 'tutorReadAloudUnavailable' : 'tutorVoiceReadError') }}
    </p>
  </div>
</template>
