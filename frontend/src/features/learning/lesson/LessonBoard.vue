<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Focus } from '@lucide/vue'
import type { BoardItem, LearnerLesson } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import BoardButton from '../board/BoardButton.vue'
import BoardStage from '../board/BoardStage.vue'
import { textLanguage } from '../objects/language'
import { provideLessonMacros } from '../objects/lessonMath'
import { useLessonFrames } from './frames'
import LessonFrames from './LessonFrames.vue'
import LessonPageView from './LessonPageView.vue'
import LessonPlayer from './LessonPlayer.vue'
import LessonStart from './LessonStart.vue'
import { provideLessonPlayback, type LessonPlayback } from './useLessonPlayback'

/**
 * A lesson as it is played, for its learners and for the authors who preview it: its pages are frames the camera follows,
 * with its start card and its player over them. In a `column`, as phones show it, the current page is read from top to
 * bottom with the player under it.
 */
const props = defineProps<{ label: string; document: LearnerLesson; playback: LessonPlayback; mediaUrl: (media: string) => string; title: string; objectives: string; column?: boolean }>()
const i18n = useI18nStore()
provideLessonMacros(() => props.document.macros)
provideLessonPlayback(props.playback)
const stage = useTemplateRef<InstanceType<typeof BoardStage>>('stage')
const { frames, fitPage } = useLessonFrames(props.playback, (box, animate) => stage.value?.showBox(box, animate))
// The camera fits a page above the controls, however tall they are.
const { height: controlsHeight } = useElementSize(useTemplateRef<HTMLElement>('controls'), undefined, { box: 'border-box' })
const covered = computed(() => props.column ? 0 : controlsHeight.value)
const startPadding = computed(() => `${covered.value}px`)
const page = computed(() => props.document.pages.find(({ id }) => id === props.playback.board.value.page))
/** The surface holds the lesson alone: nobody's items, and nothing chosen. */
const noItems: BoardItem[] = []
const noPreview = new Map<string, BoardItem>()
</script>

<template>
  <div class="@container relative flex min-h-0 flex-1 flex-col" data-lesson-keys>
    <div v-if="column" class="min-h-0 flex-1 overflow-y-auto bg-muted p-2" data-scrolls>
      <div v-if="!playback.applied.value" class="grid min-h-full place-items-center"><LessonStart :title="title" :objectives="objectives" @start="playback.play()" /></div>
      <template v-else-if="page">
        <p class="px-1 pb-1 text-xs font-medium text-muted-foreground">{{ i18n.t('lessonPage', { n: document.pages.indexOf(page) + 1, total: document.pages.length }) }}</p>
        <LessonPageView :page="page" :board="playback.board.value" :selected="[]" :media-url="mediaUrl" v-bind="textLanguage(document.lang)" />
      </template>
    </div>
    <div v-else class="relative isolate min-h-0 flex-1 overflow-hidden">
      <BoardStage ref="stage" :label="label" :items="noItems" :preview-ids="noPreview" :selected="[]" tool="select" readonly :frames="frames" :covered-bottom="covered">
        <template #frames><LessonFrames :lesson="document" :playback="playback" :frames="frames" :selected="[]" :media-url="mediaUrl" /></template>
      </BoardStage>
      <div v-if="!playback.applied.value" class="start-layer pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
        <LessonStart class="pointer-events-auto min-h-0" :title="title" :objectives="objectives" @start="playback.play()" />
      </div>
    </div>
    <div ref="controls" class="flex shrink-0 flex-col items-center"
      :class="column ? 'bg-background pb-[env(safe-area-inset-bottom)]' : 'pointer-events-none absolute inset-x-0 bottom-0 z-20 px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]'">
      <LessonPlayer class="w-full max-w-3xl min-w-0" :playback="playback" :lang="document.lang" :floating="!column">
        <BoardButton v-if="!column" :label="i18n.t('lessonFitPage')" class="size-9 rounded-full" @click="fitPage"><Focus aria-hidden="true" /></BoardButton>
      </LessonPlayer>
    </div>
  </div>
</template>

<style scoped>
.start-layer { padding-bottom: v-bind(startPadding); }
</style>
