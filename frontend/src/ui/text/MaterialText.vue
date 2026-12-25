<script setup lang="ts">
import type { MaterialTextFormat } from '@testready/shared'
import MarkdownText from './MarkdownText.vue'

/**
 * A material section's text by its format, the one view of material text wherever it appears (the material reader, the
 * citation sheet, a board's document viewer): Markdown rendered with its tables and math, plain text as written, its line
 * ends kept.
 */
defineProps<{ text: string; format: MaterialTextFormat }>()
</script>

<template>
  <MarkdownText v-if="format === 'markdown'" class="min-w-0 wrap-anywhere" :text="text" />
  <p v-else class="min-w-0 whitespace-pre-wrap wrap-anywhere">{{ text }}</p>
</template>
