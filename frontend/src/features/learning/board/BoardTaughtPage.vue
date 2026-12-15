<script setup lang="ts">
import { computed, toRef, watch } from 'vue'
import { lessonPageRatio, lessonPlayerBands, type BoardBox, type BoardObjectOf } from '@testready/shared'
import { useTaughtPlayback } from './useTaughtPlayback'
import { useI18nStore } from '@/i18n/store'
import LessonPageView from '../lesson/LessonPageView.vue'
import { useTaughtPage } from './taughtPages'
import LessonPlayer from '../lesson/LessonPlayer.vue'
import { textLanguage } from '../objects/language'

/**
 * A page the tutor taught on the learner's board, in its box: a caption band, under which the item is moved and selected
 * like any other, the page built up step by step with the lesson player docked under it. A proposed page starts from its
 * first step. Keeping preserves a step the learner played. Reopening a kept page shows it whole. Each step’s narration is
 * spoken by the site's speech provider as it is drawn, through the one read-aloud route in as many parts as it takes, when
 * the learner may have text read aloud; otherwise it shows as a caption for its reading time. The player takes the pointer in Select mode, and its
 * arrow keys work while it has focus, so it does not step the lecture's own lesson. Unlike a document viewer's controls,
 * the player keeps its size in the board's world, so the page keeps its share of the box at any zoom.
 */
const props = defineProps<{
  item: BoardObjectOf<'lesson', 'board'>
  box: BoardBox
  /** Whether the player takes the pointer (in Select mode); otherwise the board's tool draws over it. */
  interactive: boolean
  /** Whether the page is the tutor's proposal, not yet kept. */
  proposed: boolean
}>()
const i18n = useI18nStore()
const { playback, page } = useTaughtPlayback(toRef(props, 'item'), props.proposed)
const pages = useTaughtPage(props.item.id, playback.applied)
const column = computed(() => pages.reading.value === props.item.id ? pages.column.value : null)
let interacted = false
watch([playback.applied, playback.playing], () => { interacted = true }, { once: true })
function selectStep() {
  if (!props.proposed) pages.select([props.item.id])
}
// Keep a paused step in place when accepting the page. An untouched page opens complete.
watch(() => props.proposed, proposed => {
  if (!proposed && !interacted) playback.seek(playback.total.value)
})
const placement = computed(() => ({
  left: `${props.box.x}px`, top: `${props.box.y}px`, width: `${props.box.width}px`, height: `${props.box.height}px`,
  caption: `${lessonPlayerBands.caption}px`,
}))
</script>

<template>
  <Teleport :to="column" :disabled="!column">
    <div class="flex min-h-0 flex-col" :class="column ? 'flex-1' : 'board-taught pointer-events-none absolute overflow-hidden rounded-md border border-board-line bg-board text-board-foreground shadow-sm'">
      <p v-if="!column" class="board-taught-caption shrink-0 truncate px-1.5 text-xs">{{ i18n.t('boardTaughtPage') }}</p>
      <div class="min-h-0 flex-1" :class="column ? 'overflow-auto bg-muted p-2' : 'flex items-center justify-center overflow-hidden'"
        :data-scrolls="column ? true : undefined" v-bind="textLanguage(item.lang)">
        <div :class="!column && 'h-full max-w-full'" :style="!column && { aspectRatio: lessonPageRatio }">
          <LessonPageView :class="!column && 'size-full rounded-none shadow-none'" :page="page" :board="playback.board.value"
            :selected="[]" @select="selectStep" />
        </div>
      </div>
      <LessonPlayer class="shrink-0" :class="column || interactive ? 'pointer-events-auto' : 'pointer-events-none'" :playback="playback"
        :lang="item.lang" contained @pointerdown="selectStep" @focusin="selectStep" />
    </div>
  </Teleport>
</template>

<style scoped>
/* The page sits at its item's box in world units, whatever the camera shows. */
.board-taught { left: v-bind('placement.left'); top: v-bind('placement.top'); width: v-bind('placement.width'); height: v-bind('placement.height'); }
.board-taught-caption { height: v-bind('placement.caption'); line-height: v-bind('placement.caption'); }
</style>
