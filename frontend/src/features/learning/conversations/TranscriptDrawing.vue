<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { BoardProposal } from '@testready/shared'
import { boardBounds } from '../board/board-map'
import BoardObjectView from '../objects/BoardObjectView.vue'
import TranscriptPage from './TranscriptPage.vue'

const props = defineProps<{
  drawing: BoardProposal
  imageUrl: (media: string) => string
  canAsk: boolean
  proposed: boolean
}>()
const emit = defineEmits<{ ask: [step: number, total: number] }>()
const page = computed(() => props.drawing.shapes.find(item => item.kind === 'lesson'))
const items = computed(() => [...props.drawing.updates, ...props.drawing.shapes].filter(item => item.kind !== 'lesson' && item.kind !== 'document'))
const container = useTemplateRef<HTMLElement>('container')
const { width } = useElementSize(container)
// Preserve the shared coordinate system of labels, connectors and figures at every scale.
const bounds = computed(() => boardBounds(items.value.map(item => item.box)))
const scale = computed(() => Math.min(1, width.value / bounds.value.width))
</script>

<template>
  <TranscriptPage v-if="page" :key="page.id" :item="page" :proposed="proposed" :can-ask="canAsk" @ask="(step, total) => emit('ask', step, total)" />
  <div v-else-if="items.length" ref="container" dir="ltr" class="board-paper relative min-w-0 overflow-hidden"
    :style="{ height: bounds.height * scale + 'px' }">
    <div class="absolute left-0 top-0 origin-top-left" :style="{ transform: 'scale(' + scale + ')' }">
      <BoardObjectView v-for="item in items" :key="item.id" class="absolute" :item="item" :size="item.box" :image-url="imageUrl"
        :style="{ left: item.box.x - bounds.x + 'px', top: item.box.y - bounds.y + 'px', width: item.box.width + 'px', height: item.box.height + 'px' }" />
    </div>
  </div>
</template>
