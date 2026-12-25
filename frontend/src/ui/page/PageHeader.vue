<script setup lang="ts">
import ContentName from '../text/ContentName.vue'

/** A page's title, which may be a name from the `content`, with its description, its actions (default slot) and what it belongs to `above` it. */
defineProps<{ title: string; description?: string; content?: boolean }>()
</script>

<template>
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0 space-y-1">
      <p v-if="$slots.above" class="text-sm text-muted-foreground"><slot name="above" /></p>
      <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere text-foreground"><component :is="content ? ContentName : 'span'">{{ title }}</component></h1>
      <p v-if="description" class="max-w-prose text-sm text-muted-foreground">{{ description }}</p>
    </div>
    <div v-if="$slots.default" class="flex flex-wrap items-center gap-2">
      <slot />
    </div>
  </header>
</template>
