<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'

defineProps<{ sections: { locator: string; text: string }[]; curated?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="grid gap-5" :lang="curated ? i18n.contentLocale : undefined" dir="auto">
    <section v-for="(section, index) in sections" :key="index">
      <h2 v-if="section.locator" class="mb-2 text-sm font-medium text-muted-foreground">{{ section.locator }}</h2>
      <p class="leading-relaxed whitespace-pre-wrap wrap-anywhere">{{ section.text }}</p>
    </section>
  </div>
</template>
