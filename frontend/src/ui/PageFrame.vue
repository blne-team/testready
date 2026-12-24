<script setup lang="ts">
import PageHeader from './PageHeader.vue'
import PageTrail, { type Crumb } from './PageTrail.vue'

/**
 * The template of every page inside the shell: the places above it (`trail`), the page's title with its description and actions, and its
 * parts below, all at one distance. `width` is for what the page holds: a `column` of lists and panels, text and forms at a
 * `reading` width, or a `narrow` single task in the middle. The first two begin at the same edge, so that a title stays put
 * from page to page. A page whose title is its record's has it once the record is read.
 */
withDefaults(defineProps<{
  title?: string
  description?: string
  /** The title is a name from the content. */
  content?: boolean
  trail?: readonly Crumb[]
  width?: 'column' | 'reading' | 'narrow'
  /** The title is for screen readers alone, where the page's first part says where one is. */
  titleHidden?: boolean
  /** A record open beside the page's list takes the whole page where there is no room for both, its header too. */
  covered?: boolean
}>(), { width: 'column' })
defineSlots<{ default?: () => unknown; actions?: () => unknown; above?: () => unknown; below?: () => unknown }>()
const widths = { column: '', reading: 'w-full max-w-3xl', narrow: 'mx-auto w-full max-w-xl' } as const
</script>

<template>
  <div class="grid gap-8" :class="widths[width]">
    <h1 v-if="title && titleHidden" class="sr-only">{{ title }}</h1>
    <div v-else-if="title || trail" class="grid gap-4" :class="covered && 'max-lg:hidden'">
      <PageTrail v-if="trail" :trail="trail" />
      <PageHeader v-if="title" :title="title" :description="description" :content="content">
        <template v-if="$slots.above" #above><slot name="above" /></template>
        <template v-if="$slots.actions" #default><slot name="actions" /></template>
      </PageHeader>
      <slot name="below" />
    </div>
    <slot />
  </div>
</template>
