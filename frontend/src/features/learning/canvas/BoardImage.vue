<script setup lang="ts">
import { computed } from 'vue'
import { Image, Rect, Text, useImage } from 'vue-konva/core'
import 'konva/lib/shapes/Image'
import type { CanvasItem } from '@testready/shared'
import { itemStyle } from './canvas-map'

/** An image item on the board: the picture fitted inside the item's frame, keeping its proportions. */
const props = defineProps<{
  item: CanvasItem
  src: string
  frame: { stroke: string; strokeWidth: number; fill: string }
  /** Shown in place of a picture that could not be loaded. */
  unavailable: string
}>()
const [picture, status] = useImage(() => props.src)

const fitted = computed(() => {
  const image = picture.value
  if (!image) return
  const scale = Math.min(props.item.width / image.naturalWidth, props.item.height / image.naturalHeight)
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  return { image, width, height, x: (props.item.width - width) / 2, y: (props.item.height - height) / 2, listening: false }
})
</script>

<template>
  <Rect :config="{ width: item.width, height: item.height, cornerRadius: itemStyle.cornerRadius, ...frame }" />
  <Image v-if="fitted" :config="fitted" />
  <Text v-else-if="status === 'error'" :config="{ width: item.width, height: item.height, text: unavailable, align: 'center',
    verticalAlign: 'middle', fill: frame.stroke, listening: false }" />
</template>
