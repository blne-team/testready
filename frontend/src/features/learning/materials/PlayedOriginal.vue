<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import type { OriginalProps } from './originalProps'

/** A recording in the browser's own player. It moves to `start` when it opens and whenever that changes; `play` plays from a moment. */
const props = defineProps<OriginalProps>()
const player = useTemplateRef<HTMLMediaElement>('player')
function seek(start = props.start) {
  if (player.value && start !== undefined) player.value.currentTime = start / 1000
}
watch(() => props.start, () => seek())
defineExpose({
  play(start: number) {
    seek(start)
    void player.value?.play()
  },
})
</script>

<template>
  <component :is="view" ref="player" :src="src" controls preload="metadata" class="w-full shrink-0" :class="view === 'video' && 'bg-media-backdrop'"
    @loadedmetadata="seek()" />
</template>
