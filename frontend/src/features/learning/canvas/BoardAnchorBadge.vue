<script setup lang="ts">
import { computed } from 'vue'
import { Link2 } from '@lucide/vue'
import type { CanvasItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'

const props = defineProps<{ note: CanvasItem; label: string; disabled?: boolean }>()
const i18n = useI18nStore()
const left = computed(() => `${props.note.x + 8}px`)
const top = computed(() => `${props.note.y + props.note.height - 28}px`)
</script>

<template>
  <Button type="button" variant="outline" size="sm" class="anchor-badge absolute h-6 gap-1 rounded-full px-2 text-xs tabular-nums"
    :disabled="disabled" :aria-label="i18n.t('canvasGoToAnchor', { location: label })">
    <Link2 class="size-3" aria-hidden="true" />{{ label }}
  </Button>
</template>

<style scoped>
.anchor-badge { left: v-bind(left); top: v-bind(top); }
</style>
