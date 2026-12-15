<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Square, Volume2 } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { tutorCitationMarks, type Locale } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { requestMessage, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { markdownWords } from '@/ui/markdown'
import { claimSpeech, type SpeechClaim } from '@/ui/speechOutput'

import { canReadAloud, speakText } from './speech'

/**
 * Reads `text` aloud in `locale` with the site's speech provider, whole, in as many parts as it takes: a tutor reply in the
 * interface language, or site content in the content language. It plays through the page's one speech output, so it stops
 * a lesson's narration, and the microphone or another player stops it.
 */
const props = defineProps<{ text: string; locale: Locale; compact?: boolean }>()
const i18n = useI18nStore()
const session = useHostedSession()
const available = computed(() => canReadAloud(session.account, session.siteAi.capabilities))
const state = ref<'idle' | 'loading' | 'playing'>('idle')
const failed = ref<RequestMessage>()
let request: AbortController | undefined
let speech: SpeechClaim | undefined

/** Markdown and citation markers are for reading, not listening. */
function spokenText(markdown: string) {
  return markdownWords(markdown).replace(tutorCitationMarks.citations, '').replace(/\s+/g, ' ').trim()
}

function stop() {
  request?.abort()
  request = undefined
  speech?.release()
  speech = undefined
  state.value = 'idle'
}

async function toggle() {
  if (state.value !== 'idle') { stop(); return }
  const text = spokenText(props.text)
  if (!text) return
  failed.value = undefined
  state.value = 'loading'
  const controller = request = new AbortController()
  const claim = speech = claimSpeech(stop)
  try {
    await speakText(text, props.locale, claim, controller.signal, () => { state.value = 'playing' })
    if (!controller.signal.aborted) stop()
  } catch (error) {
    if (controller.signal.aborted) return
    session.handleDenied(error)
    stop()
    failed.value = requestMessage(error, 'tutorVoiceReadError')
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
      {{ i18n.t(failed) }}
    </p>
  </div>
</template>
