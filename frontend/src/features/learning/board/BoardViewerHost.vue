<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import type { BoardBox } from '@testready/shared'

/** Own the world box and keyboard boundary. Keep the viewer session mounted when its surface leaves the viewport. */
const props = defineProps<{ box: BoardBox; visible: boolean; interactive: boolean }>()
const root = useTemplateRef<HTMLElement>('root')
const placement = computed(() => ({
  left: `${props.box.x}px`, top: `${props.box.y}px`, width: `${props.box.width}px`, height: `${props.box.height}px`,
}))
const enabled = computed(() => props.visible && props.interactive)
function leave() {
  root.value?.closest<HTMLElement>('.board-surface')?.focus({ preventScroll: true })
}
watch(enabled, on => {
  if (!on && root.value?.contains(document.activeElement)) leave()
})
</script>

<template>
  <div ref="root" class="absolute pointer-events-none" :style="placement" :inert="!enabled" data-own-keys
    @keydown.esc.stop.prevent="leave">
    <slot :active="visible" />
  </div>
</template>
