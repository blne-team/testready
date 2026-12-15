<script setup lang="ts">
import { computed } from 'vue'
import { Link2 } from '@lucide/vue'
import type { BoardBox } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { boardMedia, itemStyle } from './board-map'

const props = defineProps<{ note: { box: BoardBox }; label: string; disabled?: boolean }>()
const i18n = useI18nStore()
// The link sits in the band a linked note keeps free at its foot.
const left = computed(() => `${props.note.box.x + itemStyle.anchorInset}px`)
const top = computed(() => `${props.note.box.y + props.note.box.height - boardMedia.captionHeight}px`)
</script>

<template>
  <Button type="button" variant="outline" size="sm" class="anchor-badge absolute h-6 gap-1 rounded-full px-2 text-xs tabular-nums"
    :disabled="disabled" :aria-label="i18n.t('boardGoToAnchor', { location: label })">
    <Link2 class="size-3" aria-hidden="true" />{{ label }}
  </Button>
</template>

<style scoped>
.anchor-badge { left: v-bind(left); top: v-bind(top); }
</style>
