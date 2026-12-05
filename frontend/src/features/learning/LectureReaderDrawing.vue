<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Arrow, Ellipse, Group, Layer, Line, Rect, Stage, Text } from 'vue-konva/core'
import './canvas/konvaShapes'
import { canvasLimits, type CanvasItem } from '@testready/shared'
import { boardColors, canvasBounds, canvasPalette, drawingBounds } from './canvas/canvas-map'
import { fittedSize, itemText, textInset } from './canvas/itemText'

const props = defineProps<{ items: CanvasItem[]; region: CanvasItem[] }>()
const figure = useTemplateRef('figure')
const { width, height } = useElementSize(figure)
const inset = 8
const strokeWidth = 1.4
const minimumLabelSize = 12
const minimumArrowTip = 5
const arrowTip = 9
const bounds = computed(() => {
  const box = canvasBounds(props.region.map(drawingBounds))
  return { ...box, width: Math.max(box.width, canvasLimits.minSize), height: Math.max(box.height, canvasLimits.minSize) }
})
const ratio = computed(() => `${bounds.value.width} / ${bounds.value.height}`)
const zoom = computed(() => Math.max(0, Math.min(1, (width.value - inset * 2) / bounds.value.width, (height.value - inset * 2) / bounds.value.height)))
const config = computed(() => ({
  width: width.value, height: height.value,
  x: (width.value - bounds.value.width * zoom.value) / 2 - bounds.value.x * zoom.value,
  y: (height.value - bounds.value.height * zoom.value) / 2 - bounds.value.y * zoom.value,
  scaleX: zoom.value, scaleY: zoom.value, listening: false,
}))

function shape(item: CanvasItem) {
  return { fill: canvasPalette[item.color].fill, stroke: canvasPalette[item.color].stroke, strokeWidth, strokeScaleEnabled: false }
}

function line(item: CanvasItem) {
  const stroke = canvasPalette[item.color].stroke
  const tip = Math.max(arrowTip, minimumArrowTip / zoom.value)
  return {
    points: item.points, fill: stroke, stroke, strokeWidth, strokeScaleEnabled: false,
    pointerLength: tip, pointerWidth: tip, lineCap: 'round', lineJoin: 'round',
  } as const
}

function label(item: CanvasItem) {
  const connectorLabel = item.kind === 'text'
  const top = connectorLabel ? 0 : textInset
  const width = item.width - textInset * 2
  const height = item.height - top * 2
  const size = Math.max(itemText.label, Math.round(minimumLabelSize / zoom.value))
  return {
    x: textInset, y: top, width, height, text: item.text,
    fontFamily: itemText.font, fontSize: fittedSize(item.text, width, height, size), lineHeight: itemText.lineHeight,
    fill: canvasPalette[item.color].stroke, align: connectorLabel ? 'left' : 'center', verticalAlign: 'middle', ellipsis: true,
  }
}
</script>

<template>
  <figure ref="figure" class="reader-diagram relative mx-auto w-full min-h-12 rounded-lg border">
    <div v-if="zoom > 0" class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <Stage :config="config">
        <Layer>
          <Group v-for="item in items" :key="item.id" :config="{ x: item.x, y: item.y }">
            <Arrow v-if="item.kind === 'arrow'" :config="line(item)" />
            <Line v-else-if="item.kind === 'line' || item.kind === 'stroke'" :config="line(item)" />
            <template v-else>
              <Ellipse v-if="item.kind === 'ellipse'" :config="{ x: item.width / 2, y: item.height / 2, radiusX: item.width / 2, radiusY: item.height / 2, ...shape(item) }" />
              <Rect v-else :config="{ width: item.width, height: item.height, cornerRadius: 6, ...shape(item),
                ...(item.kind === 'text' ? { fill: boardColors.textCard, strokeWidth: 0 } : {}) }" />
              <Text :config="label(item)" />
            </template>
          </Group>
        </Layer>
      </Stage>
    </div>
    <figcaption class="sr-only">{{ items.map(item => item.text).filter(Boolean).join(' · ') }}</figcaption>
  </figure>
</template>

<style scoped>
.reader-diagram {
  aspect-ratio: v-bind(ratio);
}
</style>
