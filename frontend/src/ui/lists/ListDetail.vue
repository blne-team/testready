<script setup lang="ts">
/**
 * A list with the record chosen from it beside it. Where there is no room for both, the record takes the list's place, and
 * its own way back leads to the list.
 */
defineProps<{ open: boolean; label: string }>()
</script>

<template>
  <div class="grid min-w-0 items-start gap-6" :class="open && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]'">
    <div class="min-w-0" :class="open && 'max-lg:hidden'"><slot /></div>
    <Transition enter-active-class="transition duration-200 ease-out-strong" enter-from-class="opacity-0 translate-x-3 rtl:-translate-x-3">
      <section v-if="open" :aria-label="label" class="min-w-0 lg:sticky lg:top-[calc(var(--site-header-height)+1.5rem)] lg:max-h-[calc(100dvh-var(--site-header-height)-3rem)] lg:overflow-y-auto lg:rounded-2xl lg:border lg:p-5">
        <slot name="detail" />
      </section>
    </Transition>
  </div>
</template>
