<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { formatMediaTime, lessonCaptions, type LessonMedia, type Locale } from '@testready/shared'
import { ChevronRight, MessageCircleQuestion } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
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
  <section class="my-4 grid gap-3" :lang="locale" dir="auto">
    <component :is="video ? 'video' : 'audio'" ref="player" :src="src" controls playsinline preload="metadata"
      :aria-label="title" class="block w-full max-w-full" :class="{ 'aspect-video rounded-lg bg-black': video }"
      @loadedmetadata="metadata" @play="emit('play')" @timeupdate="updateTime" @error="failed = true; ready = false">
      <track v-if="captions" kind="captions" :src="captions" :srclang="locale" :label="i18n.t('lessonTranscript')" />
    </component>
    <p v-if="failed" role="alert" class="text-sm text-destructive">{{ i18n.t('lessonMediaPlaybackError') }}</p>
    <div v-if="canAsk || chapters.length || media.cues.length" class="grid justify-items-start gap-2 text-sm">
      <div v-if="canAsk || (checkpoint && ready && playbackMs >= checkpoint.startMs)" class="flex flex-wrap gap-2">
        <Button v-if="canAsk" variant="secondary" size="sm" :disabled="!ready" @click="ask">
          <MessageCircleQuestion aria-hidden="true" />{{ i18n.t('lessonAskMoment') }}
        </Button>
        <Button v-if="checkpoint && ready && playbackMs >= checkpoint.startMs" variant="outline" size="sm"
          :disabled="practising" @click="pause(); emit('practise')">{{ i18n.t('lessonPracticeCheckpoint') }}</Button>
      </div>
      <Collapsible v-if="chapters.length" v-slot="{ open }" class="w-full">
        <CollapsibleTrigger class="flex items-center gap-1 py-1 font-medium">
          <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open }" aria-hidden="true" />{{ i18n.t('lessonChapters') }}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul class="grid gap-1 ps-5">
            <li v-for="cue in chapters" :key="`${cue.startMs}:${cue.chapter}`">
              <button type="button" class="text-primary tabular-nums underline underline-offset-2" @click="seek(cue.startMs)">
                {{ formatMediaTime(cue.startMs) }} · {{ cue.checkpoint ? i18n.t('lessonPracticeCheckpoint') : cue.chapter }}
              </button>
            </li>
          </ul>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible v-if="media.cues.length" v-slot="{ open }" class="w-full">
        <CollapsibleTrigger class="flex items-center gap-1 py-1 font-medium">
          <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open }" aria-hidden="true" />{{ i18n.t('lessonTranscript') }}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ol class="grid gap-2 ps-5">
            <li v-for="(cue, index) in media.cues" :key="index" class="flex gap-2">
              <button type="button" class="shrink-0 self-start whitespace-nowrap text-primary tabular-nums underline underline-offset-2" @click="seek(cue.startMs)">
                {{ formatMediaTime(cue.startMs) }}
              </button>
              <span class="whitespace-pre-line">{{ cue.text }}</span>
            </li>
          </ol>
        </CollapsibleContent>
      </Collapsible>
    </div>
  </section>
</template>
