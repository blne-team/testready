<script setup lang="ts">
import type { LearnerMaterial, LearningMaterial } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MaterialCard from './MaterialCard.vue'
import { materialKey } from './materialKey'

defineProps<{ sections: LearningMaterial[]; materials?: LearnerMaterial[] }>()
const emit = defineEmits<{ closeSection: [section: LearningMaterial]; closeMaterial: [id: string] }>()
const i18n = useI18nStore()
</script>

<template>
  <MaterialCard v-for="section in sections" :key="materialKey(section)" :title="section.title" :lang="i18n.contentLocale"
    :details="[section.edition, section.locator].filter(Boolean).join(' · ')" :sections="[{ locator: '', text: section.text }]"
    :source-url="section.sourceUrl" @close="emit('closeSection', section)" />
  <MaterialCard v-for="material in materials" :key="material.id" :title="material.title" :sections="material.sections"
    @close="emit('closeMaterial', material.id)" />
</template>
