<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { formatMediaTime, lessonCaptions, type LessonMedia, type Locale } from '@testready/shared'
import { ChatBubbleLeftIcon } from '@heroicons/vue/24/outline'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ media: LessonMedia; src: string; title: string; locale: Locale; canAsk?: boolean; canPractise?: boolean; practising?: boolean }>()
const emit = defineEmits<{ ask: [timeMs: number]; play: []; practise: [] }>()
const i18n = useI18nStore()
const player = ref<HTMLMediaElement>()
const captions = ref('')
const ready = ref(false)
const failed = ref(false)
const chapters = computed(() => props.media.cues.filter(cue => cue.chapter || (props.canPractise && cue.checkpoint)))
const checkpoint = computed(() => props.canPractise ? chapters.value.find(cue => cue.checkpoint) : undefined)
const playbackMs = ref(0)
const video = computed(() => props.media.contentType === 'video/mp4')
let pendingSeek: number | undefined

watchEffect(cleanup => {
  if (!video.value || !props.media.cues.length) return
  const url = URL.createObjectURL(new Blob([lessonCaptions(props.media.cues)], { type: 'text/vtt' }))
  captions.value = url
  cleanup(() => { URL.revokeObjectURL(url); captions.value = '' })
})

function seek(timeMs: number, focus = true) {
  if (!player.value || failed.value) return
  if (ready.value) player.value.currentTime = Math.min(timeMs / 1000, player.value.duration)
  else pendingSeek = timeMs
  playbackMs.value = timeMs
  if (focus) player.value.focus({ preventScroll: true })
}

function metadata() {
  ready.value = true
  if (pendingSeek === undefined) return
  seek(pendingSeek, false)
  pendingSeek = undefined
}

function pause() { player.value?.pause() }
function updateTime() { playbackMs.value = Math.round((player.value?.currentTime ?? 0) * 1000) }

function ask() {
  if (!player.value || !ready.value) return
  pause()
  emit('ask', Math.min(props.media.durationMs, Math.round(player.value.currentTime * 1000)))
}

defineExpose({ seek, pause })
</script>

<template>
  <section class="lesson-media" :lang="locale" dir="auto">
    <component :is="video ? 'video' : 'audio'" ref="player" :src="src" controls playsinline preload="metadata"
      :aria-label="title" @loadedmetadata="metadata" @play="emit('play')" @timeupdate="updateTime" @error="failed = true; ready = false">
      <track v-if="captions" kind="captions" :src="captions" :srclang="locale" :label="i18n.t('lessonTranscript')" />
    </component>
    <p v-if="failed" role="alert" class="text-sm">{{ i18n.t('lessonMediaPlaybackError') }}</p>
    <div v-if="canAsk || chapters.length || media.cues.length" class="lesson-media-actions">
      <button v-if="canAsk" type="button" class="btn-tonal" :disabled="!ready" @click="ask">
        <ChatBubbleLeftIcon class="size-4" aria-hidden="true" />{{ i18n.t('lessonAskMoment') }}
      </button>
      <details v-if="chapters.length">
        <summary>{{ i18n.t('lessonChapters') }}</summary>
        <ul class="space-y-1">
          <li v-for="cue in chapters" :key="`${cue.startMs}:${cue.chapter}`">
            <button type="button" class="cue-time" @click="seek(cue.startMs)">{{ formatMediaTime(cue.startMs) }} · {{ cue.checkpoint ? i18n.t('lessonPracticeCheckpoint') : cue.chapter }}</button>
          </li>
        </ul>
      </details>
      <button v-if="checkpoint && ready && playbackMs >= checkpoint.startMs" type="button" class="btn-outlined"
        :disabled="practising" @click="pause(); emit('practise')">{{ i18n.t('lessonPracticeCheckpoint') }}</button>
      <details v-if="media.cues.length">
        <summary>{{ i18n.t('lessonTranscript') }}</summary>
        <ol class="space-y-2">
          <li v-for="(cue, index) in media.cues" :key="index" class="flex gap-2">
            <button type="button" class="cue-time shrink-0 self-start whitespace-nowrap" @click="seek(cue.startMs)">{{ formatMediaTime(cue.startMs) }}</button>
            <span class="whitespace-pre-line">{{ cue.text }}</span>
          </li>
        </ol>
      </details>
    </div>
  </section>
</template>

<style scoped>
.lesson-media { display: grid; gap: .65rem; margin-block: 1.15rem; }
video, audio { display: block; width: 100%; max-width: 100%; }
video { background: #14191f; border-radius: .65rem; aspect-ratio: 16 / 9; }
.lesson-media-actions { display: grid; justify-items: start; gap: .45rem; font-size: .9rem; }
.lesson-media-actions .btn-tonal { display: inline-flex; align-items: center; gap: .45rem; }
details { width: 100%; }
summary { cursor: pointer; font-weight: 650; padding-block: .35rem; width: fit-content; }
.cue-time { color: rgb(var(--md-primary)); text-decoration: underline; text-underline-offset: .18em; font-variant-numeric: tabular-nums; }
</style>
