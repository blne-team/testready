<script setup lang="ts">
import { computed } from 'vue'
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'

/**
 * A slider along a sequence of `max` steps, such as a lesson's timeline: `marks` divide the track (where pages begin), and
 * the track past `limit` is shaded and out of reach. The thumb carries the slider's name and speaks its value as
 * `valueText`, which a single shadcn-vue slider thumb cannot. A `textSized` slider (in a lesson, whose type scales with its
 * page) sizes its thumb by the text around it rather than the interface's.
 */
const props = defineProps<{ max: number; limit: number; marks: readonly number[]; label: string; valueText: string; textSized?: boolean }>()
const value = defineModel<number>({ required: true })

const percent = (step: number) => `${props.max ? step / props.max * 100 : 0}%`
const blocked = computed(() => ({ insetInlineStart: percent(props.limit) }))
const markStyles = computed(() => props.marks.map(mark => ({ insetInlineStart: percent(mark) })))

function move(next: number[] | undefined) {
  if (next?.[0] !== undefined) value.value = Math.min(next[0], props.limit)
}
</script>

<template>
  <SliderRoot :model-value="[value]" :max="max" :step="1" class="relative flex w-full touch-none items-center select-none"
    @update:model-value="move">
    <SliderTrack class="relative h-1.5 grow overflow-hidden rounded-full bg-muted">
      <SliderRange class="absolute h-full bg-primary" />
      <span v-if="limit < max" class="absolute inset-y-0 end-0 bg-muted-foreground/25" :style="blocked" aria-hidden="true" />
      <span v-for="(mark, index) in markStyles" :key="index" class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-background rtl:translate-x-1/2"
        :style="mark" aria-hidden="true" />
    </SliderTrack>
    <SliderThumb :aria-label="label" :aria-valuetext="valueText"
      class="block shrink-0 rounded-full border border-primary bg-background shadow-sm ring-ring/50 transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden"
      :class="textSized ? 'size-[1em]' : 'size-4'" />
  </SliderRoot>
</template>
