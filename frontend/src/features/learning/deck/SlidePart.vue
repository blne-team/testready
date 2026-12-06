<script setup lang="ts">
import MarkdownText from '@/ui/MarkdownText.vue'
import { useSlideContext } from './slideContext'

defineProps<{ part?: string; text?: string; as?: string }>()
const { focus } = useSlideContext()
</script>

<template>
  <component :is="as ?? 'div'" :data-beat="part && focus(part)" :inert="!!part && focus(part) === 'hidden'">
    <MarkdownText v-if="text !== undefined" inline :text="text" />
    <slot />
  </component>
</template>
