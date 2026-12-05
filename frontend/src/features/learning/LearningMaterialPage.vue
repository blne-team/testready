<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ExternalLink } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import MaterialSections from './MaterialSections.vue'
import { useLearningOverview } from './learningContext'
import { materialKey } from './materialKey'

const route = useRoute()
const i18n = useI18nStore()
const overview = useLearningOverview()
const material = computed(() => overview.value.sections.find(item => materialKey(item) === route.params.key))
</script>

<template>
  <article v-if="material" class="grid max-w-3xl gap-5">
    <header class="border-b pb-4" v-bind="i18n.content">
      <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere">{{ material.title }}</h1>
      <p v-if="material.edition" class="mt-1 text-sm text-muted-foreground">{{ material.edition }}</p>
    </header>
    <MaterialSections :sections="[material]" curated />
    <a v-if="material.sourceUrl" :href="material.sourceUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-primary underline underline-offset-2">
      {{ i18n.t('lectureOriginalSource') }}<ExternalLink class="size-3.5" aria-hidden="true" />
    </a>
  </article>
  <WorkspaceNotice v-else :text="i18n.t('learningUnavailable')" tone="error" />
</template>
