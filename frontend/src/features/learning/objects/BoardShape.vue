<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import svgpath from 'svgpath'
import { getStroke } from 'perfect-freehand'
import type { BoardObjectOf } from '@testready/shared'
import { traceStroke } from './presentation'
import { boardTone } from './boardTone'
import { drawing, type DrawingKind } from './drawing'

/**
 * A drawing in its box, wherever it sits: an author's shape in a lesson figure, or a learner's or the tutor's shape or
 * ink on the board. It is drawn at the box's real pixel size, so strokes and arrowheads keep their proportions whatever
 * the box's aspect, and it stays crisp at any zoom. Points and paths are in the box's own 0–100 coordinates. A board item
 * passes its `size`; a lesson figure measures its box.
 */
const props = defineProps<{ shape: BoardObjectOf<DrawingKind>; trace?: number; size?: { width: number; height: number } }>()
const host = useTemplateRef<HTMLElement>('host')
/** A lesson figure's box, measured; a board item, which has its size, is not observed. */
const measured = useElementSize(() => props.size ? undefined : host.value)
const width = computed(() => props.size?.width ?? measured.width.value)
const height = computed(() => props.size?.height ?? measured.height.value)

const points = computed(() => {
  const values = 'points' in props.shape ? props.shape.points : []
  const pairs: [number, number][] = []
  for (let index = 0; index + 1 < values.length; index += 2) pairs.push([values[index]! * width.value / 100, values[index + 1]! * height.value / 100])
  return pairs
})
const polyline = computed(() => points.value.map(point => point.join(',')).join(' '))
/** The arrowhead at the last point, along the last segment. */
const head = computed(() => {
  const [from, to] = points.value.slice(-2)
  if (props.shape.kind !== 'arrow' || !from || !to) return ''
  const { ratio, min, max, spread } = drawing.head
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
  const length = Math.min(max, Math.max(min, Math.min(width.value, height.value) * ratio))
  const wing = (side: number) => `${to[0] - length * Math.cos(angle + side * spread)},${to[1] - length * Math.sin(angle + side * spread)}`
  return `M${wing(1)} L${to.join(',')} L${wing(-1)}`
})
/** A pen or highlighter stroke: its points smoothed into a filled outline by perfect-freehand. */
const ink = computed(() => {
  if (props.shape.kind !== 'stroke') return ''
  const outline = getStroke(points.value, props.shape.highlighter ? drawing.highlighter : drawing.pen)
  return outline.length ? `M${outline.map(point => point.join(',')).join(' L')} Z` : ''
})
// Project into the same units as polylines. Scaling a non-scaling stroke breaks pathLength dashes in Chrome.
const path = computed(() => props.shape.kind === 'path'
  ? svgpath(props.shape.d).scale(width.value / 100, height.value / 100).toString() : '')
const trace = computed(() => props.trace ? traceStroke(props.trace) : undefined)
const dash = computed(() => 'dashed' in props.shape && props.shape.dashed ? drawing.dash : undefined)
const fillOpacity = computed(() => 'fill' in props.shape && props.shape.fill ? drawing.fillOpacity : 0)
const inset = drawing.inset
</script>

<template>
  <div ref="host" class="size-full" :class="boardTone[shape.color]">
    <svg v-if="width && height" :viewBox="`0 0 ${width} ${height}`" :width="width" :height="height" class="size-full overflow-visible"
      :class="{ 'board-highlighter': shape.kind === 'stroke' && shape.highlighter }" aria-hidden="true"
      fill="currentColor" stroke="currentColor" :stroke-width="drawing.width" stroke-linecap="round" stroke-linejoin="round">
      <rect v-if="shape.kind === 'rectangle'" :x="inset" :y="inset" :width="Math.max(0, width - inset * 2)" :height="Math.max(0, height - inset * 2)"
        :rx="drawing.radius" :fill-opacity="fillOpacity" :stroke-dasharray="dash" />
      <ellipse v-else-if="shape.kind === 'ellipse'" :cx="width / 2" :cy="height / 2" :rx="Math.max(0, width / 2 - inset)" :ry="Math.max(0, height / 2 - inset)"
        :fill-opacity="fillOpacity" :stroke-dasharray="dash" />
      <template v-else-if="shape.kind === 'line' || shape.kind === 'arrow'">
        <polyline :points="polyline" fill="none" :stroke-dasharray="dash" />
        <polyline v-if="trace" :points="polyline" v-bind="trace" />
        <path v-if="head" :d="head" fill="none" />
      </template>
      <path v-else-if="shape.kind === 'stroke'" :d="ink" stroke="none" :opacity="shape.highlighter ? drawing.highlighterOpacity : 1" />
      <template v-else>
        <path :d="path" :fill-opacity="fillOpacity" :stroke-dasharray="dash" />
        <path v-if="trace" :d="path" v-bind="trace" />
      </template>
    </svg>
  </div>
</template>

<style scoped>
/* The highlighter takes a brighter shade of its colour, so writing under it stays readable. */
.board-highlighter { color: color-mix(in srgb, currentColor 55%, white); }
</style>
