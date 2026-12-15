<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Settings2 } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import TimelineSlider from '@/ui/TimelineSlider.vue'
import { useI18nStore } from '@/i18n/store'
import { lessonPlaybackPace, lessonPlayerBands } from '@testready/shared'
import type { LessonPlayback } from './useLessonPlayback'

/**
 * The lesson's player: one row of controls. The learner steps through at their own pace (Previous, Next, or the arrow
 * keys) or plays the lesson on its own, and scrubs to any step they can reach; the track marks where each page begins, and
 * shades what lies past a question they have not answered yet. Captions turns the lesson's subtitles on and off. On a
 * board the player floats as a pill; under a phone's page it is docked. The default slot adds controls of the page that
 * shows the lesson.
 */
const props = defineProps<{
  playback: LessonPlayback
  /** Floats over the board as a compact player, instead of a bar docked under a page. */
  floating?: boolean
  /**
   * Takes the arrow keys only while it has focus, as a page taught on the board does; otherwise from the lesson's board
   * (`data-lesson-keys`) and the page around it, but not from what sits beside the lesson, such as the tutor.
   */
  contained?: boolean
}>()
const root = useTemplateRef<HTMLElement>('root')
const i18n = useI18nStore()
const { applied, playing, total, reachable, current, pages, pageStarts, rate, captions } = props.playback
const pageNumber = computed(() => Math.max(1, pages.value.indexOf(current.value?.page ?? '') + 1))
const position = computed(() => i18n.t('lessonPosition', {
  page: pageNumber.value, pages: pages.value.length, n: current.value?.number ?? 0, total: current.value?.count ?? 0,
}))
/** The step on its page, in short: each page carries its own number on the board, so the full position is only spoken. */
const stepOnPage = computed(() => `${i18n.n(current.value?.number ?? 0)}/${i18n.n(current.value?.count ?? 0)}`)
const canGoOn = computed(() => applied.value < reachable.value)
/** The row's height, its border within it; docked at a screen's bottom edge it also keeps clear of the safe area. */
const controls = `${lessonPlayerBands.controls}px`

/** Whether a key pressed on `target` is for the lesson: pressed on the lesson's board, or with nothing focused. */
function forLesson(target: HTMLElement | null) {
  if (props.contained || !target || target === document.body) return true
  return !!root.value?.closest('[data-lesson-keys]')?.contains(target)
}

// The arrow keys step through the lesson, unless the learner is typing or using a control that takes them.
useEventListener(() => props.contained ? root.value : window, 'keydown', (event: KeyboardEvent) => {
  const target = event.target as HTMLElement | null
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !forLesson(target) ||
    target?.closest('input, textarea, select, [contenteditable="true"], [role="slider"]')) return
  // At either end the key still belongs to this page, even though it cannot step any further.
  if (props.contained && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) event.stopPropagation()
  if (event.key === 'ArrowRight' && canGoOn.value) props.playback.next()
  else if (event.key === 'ArrowLeft' && applied.value > 0) props.playback.previous()
  else return
  event.preventDefault()
})
</script>

<template>
  <div ref="root" class="flex w-full items-center gap-1 bg-background px-1.5 text-foreground" role="group" :aria-label="i18n.t('lessonTimeline')"
    :class="floating ? 'lesson-controls rounded-full border shadow-lg' : 'lesson-controls-docked border-t pb-[env(safe-area-inset-bottom)]'">
    <Button variant="ghost" size="icon" class="rounded-full pointer-coarse:size-11" :aria-label="i18n.t('lessonPreviousStep')" :title="i18n.t('lessonPreviousStep')"
      :disabled="!applied" @click="playback.previous()"><ChevronLeft class="rtl:rotate-180" aria-hidden="true" /></Button>
    <Button size="icon" class="rounded-full pointer-coarse:size-11" :aria-label="i18n.t(playing ? 'lecturePause' : 'lecturePlay')"
      :title="i18n.t(playing ? 'lecturePause' : 'lecturePlay')" @click="playing ? playback.pause() : playback.play()">
      <Pause v-if="playing" aria-hidden="true" /><Play v-else class="translate-x-px" aria-hidden="true" />
    </Button>
    <Button variant="ghost" size="icon" class="rounded-full pointer-coarse:size-11" :aria-label="i18n.t('lessonNextStep')" :title="i18n.t('lessonNextStep')"
      :disabled="!canGoOn" @click="playback.next()"><ChevronRight class="rtl:rotate-180" aria-hidden="true" /></Button>
    <Button variant="ghost" size="icon" class="hidden rounded-full text-muted-foreground sm:inline-flex pointer-coarse:size-11" :aria-label="i18n.t('lessonReplayStep')"
      :title="i18n.t('lessonReplayStep')" :disabled="!applied" @click="playback.replay()"><RotateCcw aria-hidden="true" /></Button>
    <span class="hidden min-w-9 px-1 text-center text-xs font-medium text-muted-foreground tabular-nums sm:inline" :title="position" aria-hidden="true">{{ stepOnPage }}</span>
    <TimelineSlider class="mx-2 min-w-16 flex-1" :model-value="applied" :max="total" :limit="reachable" :marks="pageStarts"
      :label="i18n.t('lessonTimeline')" :value-text="position" @update:model-value="playback.seek" />
    <!-- Playback settings, as video players keep them: speed and captions in one menu, so the row fits a phone. -->
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button variant="ghost" size="icon" class="rounded-full pointer-coarse:size-11" :aria-label="i18n.t('lessonPlaybackSettings')"
          :title="i18n.t('lessonPlaybackSettings')"><Settings2 aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" class="min-w-40">
        <DropdownMenuCheckboxItem :model-value="captions" @update:model-value="captions = $event === true">{{ i18n.t('lectureCaptions') }}</DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{{ i18n.t('lecturePlaybackSpeed') }}</DropdownMenuLabel>
        <DropdownMenuRadioGroup :model-value="String(rate)" @update:model-value="playback.setRate(Number($event))">
          <DropdownMenuRadioItem v-for="value in lessonPlaybackPace.rates" :key="value" :value="String(value)">{{ i18n.n(value) }}×</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    <slot />
  </div>
</template>

<style scoped>
.lesson-controls { height: v-bind(controls); }
.lesson-controls-docked { height: calc(v-bind(controls) + env(safe-area-inset-bottom)); }
</style>
