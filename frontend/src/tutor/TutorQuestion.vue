<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'

defineProps<{ text?: string; image?: string }>()
const i18n = useI18nStore()
</script>

<template>
  <div v-if="text || image" class="max-w-[min(90%,52ch)] self-end justify-self-end rounded-2xl rounded-ee-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground wrap-anywhere whitespace-pre-wrap" dir="auto">
    <span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>
    <img v-if="image" :src="image" :alt="i18n.t('workspaceTutorAttachedImage')" class="max-h-52 max-w-full rounded-lg object-contain" />
    <p v-if="text" :class="{ 'mt-2': image }">{{ text }}</p>
  </div>
</template>
