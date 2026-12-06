<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CanvasItem } from '@testready/shared'
import { useMediaSeek } from '../useMediaSeek'
import { notesAt } from './notesAt'
import BoardPlayerActions from './BoardPlayerActions.vue'
import { boardMedia } from './canvas-map'

const props = defineProps<{ item?: CanvasItem; startMs?: number; src: string; video: boolean; label: string; notes?: CanvasItem[]; inline?: boolean; canAnnotate?: boolean }>()
const emit = defineEmits<{ play: []; note: [timeMs: number]; reveal: [timeMs: number] }>()
const left = computed(() => `${(props.item?.x ?? 0)}px`)
const top = computed(() => `${(props.item?.y ?? 0) + boardMedia.captionHeight}px`)
const width = computed(() => `${(props.item?.width ?? 0)}px`)
const height = computed(() => `${Math.max(0, (props.item?.height ?? 0) - boardMedia.captionHeight)}px`)
const start = computed(() => props.item?.startMs ?? props.startMs ?? 0)
const player = ref<HTMLMediaElement>()
const current = ref<number>()
const media = useMediaSeek(player, () => props.src, true)
watch(() => props.src, () => { current.value = undefined })

function moment() { return media.moment(start.value) }
function seek(timeMs: number) { media.seek(timeMs); current.value = moment() }
function loaded() { media.metadata(); current.value = moment() }

const count = computed(() => notesAt(props.notes ?? [], { timeMs: current.value ?? start.value }).length)

defineExpose({ seek, moment })
</script>

<template>
  <div class="board-clip flex flex-col overflow-hidden bg-background text-foreground" :class="inline ? 'rounded-md border' : 'board-clip-position absolute rounded-b-md'">
    <video v-if="video" ref="player" class="min-h-0 w-full flex-1 bg-muted" :class="{ 'aspect-video': inline }" controls preload="none" :src="src" :aria-label="label"
      @play="emit('play')" @loadedmetadata="loaded" @error="media.playbackError" @timeupdate="current = moment()" />
    <audio v-else ref="player" class="w-full" controls preload="none" :src="src" :aria-label="label"
      @play="emit('play')" @loadedmetadata="loaded" @error="media.playbackError" @timeupdate="current = moment()" />
    <div v-if="canAnnotate || count" class="flex justify-end border-t px-1">
      <BoardPlayerActions :notes="count" :can-annotate="canAnnotate" @note="emit('note', moment())" @reveal="emit('reveal', moment())" />
    </div>
  </div>
</template>

<style scoped>
.board-clip-position {
  left: v-bind(left);
  top: v-bind(top);
  width: v-bind(width);
  height: v-bind(height);
}
</style>
