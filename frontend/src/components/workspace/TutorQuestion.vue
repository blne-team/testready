<script setup lang="ts">
import { useI18nStore } from '@/stores/i18n'

defineProps<{ text?: string; image?: string }>()
const i18n = useI18nStore()
</script>

<template>
  <div v-if="text || image" class="tutor-question" dir="auto">
    <span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>
    <img v-if="image" :src="image" :alt="i18n.t('workspaceTutorAttachedImage')"
      class="max-h-52 max-w-full rounded-lg object-contain" />
    <p v-if="text" :class="{ 'mt-2': image }">{{ text }}</p>
  </div>
</template>
