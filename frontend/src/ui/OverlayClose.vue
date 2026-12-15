<script setup lang="ts">
import { X } from '@lucide/vue'
import { DialogClose } from 'reka-ui'
import { useI18nStore } from '@/i18n/store'

const i18n = useI18nStore()
</script>

<template>
  <DialogClose :aria-label="i18n.t('overlayClose')" data-slot="overlay-close"
    class="ring-offset-background focus:ring-ring data-[state=open]:bg-accent absolute top-4 end-4 rounded-xs opacity-70
      transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
    <X class="size-4" aria-hidden="true" />
  </DialogClose>
</template>
