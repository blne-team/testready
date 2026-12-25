<script setup lang="ts">
import { useId } from 'vue'

/** A named part of a page, or, one level down, of a `panel` beside a list. A title from the content goes in its slot. */
defineProps<{ title?: string; panel?: boolean }>()
defineSlots<{ default?: () => unknown; title?: () => unknown; actions?: () => unknown }>()
const id = useId()
</script>

<template>
  <section class="grid min-w-0 content-start" :class="panel ? 'gap-2' : 'gap-3'" :aria-labelledby="id">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <component :is="panel ? 'h3' : 'h2'" :id="id" class="min-w-0 font-semibold wrap-anywhere" :class="!panel && 'text-lg'"><slot name="title">{{ title }}</slot></component>
      <slot name="actions" />
    </div>
    <slot />
  </section>
</template>
