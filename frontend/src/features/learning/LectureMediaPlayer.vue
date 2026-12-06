<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { formatMediaTime, recordingCaptions, type LectureRecording } from '@testready/shared'
import { ChevronRight, MessageCircleQuestion } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { isVideo } from './canvas/playerLocation'
import { useMediaSeek } from './useMediaSeek'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ media: LectureRecording; src: string; title: string; canAsk?: boolean }>()
const emit = defineEmits<{ ask: [timeMs: number]; play: [] }>()
const i18n = useI18nStore()
const player = ref<HTMLMediaElement>()
const captions = ref('')
// The recording loads when the learner plays it or jumps into it, not on every visit to the lecture.
const { ready, failed, seek, metadata, playbackError, moment } = useMediaSeek(player, () => props.src, true)
const chapters = computed(() => props.media.cues.filter(cue => cue.chapter || cue.checkpoint))
const video = computed(() => isVideo(props.media.contentType))

watchEffect(cleanup => {
  if (!video.value || !props.media.cues.length) return
  const url = URL.createObjectURL(new Blob([recordingCaptions(props.media.cues)], { type: 'text/vtt' }))
  captions.value = url
  cleanup(() => { URL.revokeObjectURL(url); captions.value = '' })
})

function pause() { player.value?.pause() }

function ask() {
  if (!player.value || !ready.value) return
  pause()
  emit('ask', Math.min(props.media.durationMs, moment()))
}

defineExpose({ seek: (timeMs: number) => seek(timeMs, true), pause })
</script>

<template>
  <section class="my-4 grid gap-3" v-bind="i18n.content">
    <component :is="video ? 'video' : 'audio'" ref="player" :src="src" controls playsinline preload="none"
      :aria-label="title" class="block w-full max-w-full" :class="{ 'aspect-video rounded-lg bg-muted': video }"
      @loadedmetadata="metadata" @play="emit('play')" @error="playbackError">
      <track v-if="captions" kind="captions" :src="captions" :srclang="i18n.contentLocale" :label="i18n.t('lectureTranscript')" />
    </component>
    <p v-if="failed" role="alert" class="text-sm text-destructive">{{ i18n.t('lectureMediaPlaybackError') }}</p>
    <div v-if="canAsk || chapters.length || media.cues.length" class="grid justify-items-start gap-2 text-sm">
      <Button v-if="canAsk" variant="secondary" size="sm" :disabled="!ready" @click="ask">
        <MessageCircleQuestion aria-hidden="true" />{{ i18n.t('lectureAskMoment') }}
      </Button>
      <Collapsible v-if="chapters.length" v-slot="{ open }" class="w-full">
        <CollapsibleTrigger class="flex items-center gap-1 py-1 font-medium">
          <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open }" aria-hidden="true" />{{ i18n.t('lectureChapters') }}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul class="grid gap-1 ps-5">
            <li v-for="cue in chapters" :key="`${cue.startMs}:${cue.chapter}`">
              <button type="button" class="text-primary tabular-nums underline underline-offset-2" @click="seek(cue.startMs, true)">
                {{ formatMediaTime(cue.startMs) }} · {{ cue.checkpoint ? i18n.t('lecturePracticeCheckpoint') : cue.chapter }}
              </button>
            </li>
          </ul>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible v-if="media.cues.length" v-slot="{ open }" class="w-full">
        <CollapsibleTrigger class="flex items-center gap-1 py-1 font-medium">
          <ChevronRight class="size-4 transition-transform rtl:rotate-180" :class="{ 'rotate-90! rtl:rotate-90!': open }" aria-hidden="true" />{{ i18n.t('lectureTranscript') }}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ol class="grid gap-2 ps-5">
            <li v-for="(cue, index) in media.cues" :key="index" class="flex gap-2">
              <button type="button" class="shrink-0 self-start whitespace-nowrap text-primary tabular-nums underline underline-offset-2" @click="seek(cue.startMs, true)">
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
