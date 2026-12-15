<script setup lang="ts">
import { ref, watch } from 'vue'

const props = defineProps<{ image: HTMLCanvasElement; label: string }>()
const display = ref<HTMLCanvasElement>()
watch([() => props.image, display], ([source, target]) => {
  if (!target) return
  target.width = source.width
  target.height = source.height
  target.getContext('2d')?.drawImage(source, 0, 0)
}, { flush: 'post', immediate: true })
</script>

<template>
  <canvas ref="display" class="size-full min-h-0 min-w-0 object-contain" role="img" :aria-label="label" />
</template>
