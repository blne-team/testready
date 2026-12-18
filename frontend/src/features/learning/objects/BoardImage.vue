<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BoardObject, LearnerObject } from '@testready/shared'
import ImageParts from './ImageParts'

/**
 * A stored image fitted in its box. On a lesson page an image can name parts (a photographed component, a detail of a
 * slide), drawn over it once its natural size is known.
 */
const props = defineProps<{
  item: Extract<BoardObject<'board'> | LearnerObject<'page'>, { kind: 'image' }>
  src: string
  parts?: Readonly<Record<string, string>>
}>()
const natural = ref<{ width: number; height: number }>()
const named = computed(() => 'parts' in props.item && props.item.parts?.length ? props.item : undefined)

function measure(event: Event) {
  const { naturalWidth: width, naturalHeight: height } = event.target as HTMLImageElement
  natural.value = width && height ? { width, height } : undefined
}
</script>

<template>
  <div class="relative size-full">
    <img :src="src" :alt="item.alt ?? ''" class="size-full rounded-md object-contain" loading="lazy" @load="measure">
    <ImageParts v-if="named && natural" :item="named" :natural="natural" :marks="parts" />
  </div>
</template>
