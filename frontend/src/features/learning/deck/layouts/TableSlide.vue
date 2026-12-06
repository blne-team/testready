<script setup lang="ts">
import { Info } from '@lucide/vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import SlidePart from '../SlidePart.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'table'> }>()
</script>

<template>
  <div class="slide-stack">
    <div class="slide-table-frame">
      <table class="slide-table" :aria-label="slide.title">
        <thead><tr><th v-for="(cell, index) in slide.header" :key="index" scope="col"><MarkdownText inline :text="cell" /></th></tr></thead>
        <tbody>
          <SlidePart v-for="(row, index) in slide.rows" :key="index" :part="`row:${index}`" as="tr">
            <td v-for="(cell, column) in row" :key="column"><MarkdownText inline :text="cell" /></td>
          </SlidePart>
        </tbody>
      </table>
    </div>
    <SlidePart v-if="slide.note" part="note" as="p" class="slide-note slide-icon-row">
      <Info aria-hidden="true" /><MarkdownText inline :text="slide.note" />
    </SlidePart>
  </div>
</template>
