<script setup lang="ts">
import { DocumentArrowUpIcon } from '@heroicons/vue/24/outline'
import { useI18nStore } from '@/stores/i18n'

defineProps<{ dragging: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <button
    type="button"
    class="group flex h-full min-h-[200px] w-full flex-col items-center justify-center gap-4 rounded-[32px] border-2 py-5 transition-colors disabled:opacity-60 sm:min-h-[220px]"
    :style="{
      borderColor: dragging ? 'rgb(var(--md-primary))' : 'rgb(var(--md-outline-variant) / 0.4)',
      backgroundColor: dragging ? 'rgb(var(--md-primary) / 0.08)' : 'rgb(var(--md-surface-container-low))',
    }"
  >
    <span class="flex size-20 items-center justify-center rounded-[28px] shadow-md transition-transform duration-300 group-hover:scale-105 group-active:scale-95"
      style="background-color: rgb(var(--md-primary-container)); color: rgb(var(--md-on-primary-container))">
      <DocumentArrowUpIcon class="size-10" aria-hidden="true" />
    </span>
    <span class="px-4 text-center">
      <span class="block text-title-md font-bold tracking-tight" style="color: rgb(var(--md-primary))">{{ i18n.t('genSelectFile') }}</span>
      <slot />
    </span>
  </button>
</template>
