<script setup lang="ts">
import { computed } from 'vue'
import { RotateCcw } from '@lucide/vue'
import type { BoardObjectOf } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import TimelineSlider from '@/ui/TimelineSlider.vue'
import { Button } from '@/ui/components/button'
import TextSwitch from '@/ui/TextSwitch.vue'
import { useActiveLesson } from '../lesson/useLessonPlayback'

const props = defineProps<{ item: BoardObjectOf<'control' | 'scenario', 'page'> }>()
const i18n = useI18nStore()
const playback = useActiveLesson()
const current = computed(() => playback.frame.value.control(props.item.id))
const state = computed(() => current.value?.kind === 'scenario' ? current.value.state : undefined)
const value = computed(() => current.value?.kind === 'control' ? current.value.value : 0)
const percent = computed(() => Math.round(value.value * 100))
const label = computed(() => i18n.t('lessonResetControl', { name: props.item.text }))
</script>

<template>
  <div class="pointer-events-auto space-y-[0.4em] rounded-lg border border-board-line bg-board-panel px-[0.75em] py-[0.5em] font-sans"
    data-own-keys @pointerdown.stop @click.stop>
    <div class="flex items-center gap-2">
      <span class="flex-1">{{ item.text }}</span>
      <TextSwitch v-if="item.kind === 'control' && item.input === 'switch'" :label="item.text" :model-value="!!value"
        @update:model-value="playback.interact(item.id, Number($event))" />
      <span v-else-if="item.kind === 'control'" class="tabular-nums" dir="auto">{{ i18n.n(percent) }}%</span>
      <Button variant="ghost" size="icon-sm" class="size-[2.25em] text-[length:1em]" :aria-label="label" :title="label"
        :disabled="!playback.hasOverride(item.id)" @click="playback.resetControl(item.id)">
        <RotateCcw class="size-[1.1em]" aria-hidden="true" />
      </Button>
    </div>
    <template v-if="state">
      <p role="status">{{ state.text }}</p>
      <div class="flex flex-wrap gap-2">
        <Button v-for="(action, index) in state.actions" :key="index" variant="secondary" size="sm"
          class="h-auto min-h-[2.5em] max-w-full whitespace-normal px-[0.75em] text-[length:0.92em]" @click="playback.interact(item.id, action.to)">{{ action.text }}</Button>
      </div>
    </template>
    <TimelineSlider v-if="item.kind === 'control' && item.input === 'slider'" class="h-[1.75em]" text-sized :marks="[]" :max="100" :limit="100"
      :label="item.text" :value-text="i18n.n(percent) + '%'" :model-value="percent"
      @update:model-value="playback.interact(item.id, $event / 100)" />
  </div>
</template>
