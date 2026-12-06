<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Square, Volume2 } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { speechLimits, tutorCitationMarks, type Locale } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { markdownWords } from '@/ui/markdown'

import { canReadAloud, createSpeechPlayback, requestSpeech } from './speech'

/** Reads `text` aloud in `locale` with the site's speech provider: a tutor reply in the interface language, or site content in the content language. */
const props = defineProps<{ text: string; locale: Locale; compact?: boolean }>()
const emit = defineEmits<{ start: [] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const available = computed(() => canReadAloud(session.account))
const state = ref<'idle' | 'loading' | 'playing'>('idle')
const failed = ref<'unavailable' | 'error'>()
let request: AbortController | undefined
let playback: ReturnType<typeof createSpeechPlayback> | undefined

/** Markdown and citation markers are for reading, not listening. */
function spokenText(markdown: string) {
  return markdownWords(markdown).replace(tutorCitationMarks.citations, '').replace(/\s+/g, ' ').trim().slice(0, speechLimits.textChars)
}

function stop() {
  request?.abort()
  request = undefined
  playback?.close()
  playback = undefined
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
    const player = playback = createSpeechPlayback()
    const audio = await requestSpeech(text, props.locale, controller.signal)
    const buffer = await player.decode(audio)
    if (controller.signal.aborted) return
    if (!player.play(buffer, stop)) {
      stop()
      failed.value = 'error'
      return
    }
    emit('start')
    state.value = 'playing'
  } catch (error) {
    if (controller.signal.aborted) return
    session.handleDenied(error)
    stop()
    failed.value = error instanceof HostedRequestError && error.status === 503 ? 'unavailable' : 'error'
  }
}

onUnmounted(stop)
</script>

<template>
  <div v-if="available && text" :class="compact ? 'ms-auto' : 'mt-1'">
    <Button variant="ghost" size="sm" :class="compact ? '' : '-ms-2'" :aria-pressed="state !== 'idle'" :aria-busy="state === 'loading'" @click="toggle">
      <Square v-if="state !== 'idle'" aria-hidden="true" />
      <Volume2 v-else aria-hidden="true" />
      {{ i18n.t(state === 'idle' ? 'tutorVoiceRead' : 'tutorVoiceStopReading') }}
    </Button>
    <p v-if="failed" class="text-xs text-destructive" role="alert">
      {{ i18n.t(failed === 'unavailable' ? 'tutorReadAloudUnavailable' : 'tutorVoiceReadError') }}
    </p>
  </div>
</template>
