<script setup lang="ts">
import PageTrail, { type Crumb } from './PageTrail.vue'

/**
 * The bar over a page that has the window to itself, a lecture or an attempt: the way to it, what it is, and its actions.
 * `detail` says more of it under its title, and a second row holds its progress.
 */
defineProps<{ trail: readonly Crumb[] }>()
defineSlots<{ default: () => unknown; detail?: () => unknown; actions?: () => unknown; progress?: () => unknown }>()
</script>

<template>
  <header class="grid shrink-0 gap-2 border-b bg-background px-3 py-1.5 sm:px-4">
    <div class="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
      <PageTrail :trail="trail" inline />
      <div class="min-w-0 flex-1 basis-40">
        <h1 class="truncate font-medium"><slot /></h1>
        <slot name="detail" />
      </div>
      <slot name="actions" />
    </div>
    <div v-if="$slots.progress" class="flex flex-wrap items-center gap-x-4 gap-y-2 pb-1.5"><slot name="progress" /></div>
  </header>
</template>
