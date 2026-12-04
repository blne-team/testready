<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { SpeakerWaveIcon, StopIcon } from '@heroicons/vue/24/outline'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ text: string }>()
const emit = defineEmits<{ start: [] }>()
const i18n = useI18nStore()
const engine = window.speechSynthesis
const speaking = ref(false)
const failed = ref(false)
let active: SpeechSynthesisUtterance | undefined
engine?.getVoices()

function stop() {
  if (!active) return
  active = undefined
  speaking.value = false
  engine.cancel()
}

function toggle() {
  if (speaking.value) { stop(); return }
  engine.cancel()
  failed.value = false
  const text = props.text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\d+\]|[`*_#]+/g, '').trim()
  if (!text) return
  const locale = i18n.locale.toLowerCase()
  const language = locale.split('-')[0]
  const voices = engine.getVoices().filter(voice => voice.localService && voice.lang.toLowerCase().split('-')[0] === language)
  const voice = voices.find(voice => voice.lang.toLowerCase() === locale) ?? voices[0]
  if (!voice) { failed.value = true; return }
  const speech = new SpeechSynthesisUtterance(text)
  speech.lang = i18n.locale
  speech.voice = voice
  emit('start')
  active = speech
  speaking.value = true
  const done = (error = false) => {
    if (active !== speech) return
    active = undefined
    speaking.value = false
    failed.value = error
  }
  speech.onend = () => done()
  speech.onerror = event => done(event.error !== 'interrupted' && event.error !== 'canceled')
  engine.speak(speech)
}

onUnmounted(stop)
</script>

<template>
  <div v-if="engine && text">
    <button type="button" class="btn-text inline-flex items-center gap-1.5" :aria-pressed="speaking" @click="toggle">
      <StopIcon v-if="speaking" class="size-4" aria-hidden="true" />
      <SpeakerWaveIcon v-else class="size-4" aria-hidden="true" />
      {{ i18n.t(speaking ? 'tutorVoiceStopReading' : 'tutorVoiceRead') }}
    </button>
    <p v-if="failed" class="text-xs text-[rgb(var(--md-error))]" role="alert">{{ i18n.t('tutorVoiceReadError') }}</p>
  </div>
</template>
