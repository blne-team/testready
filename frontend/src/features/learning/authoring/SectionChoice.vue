<script setup lang="ts">
import { computed, ref } from 'vue'
import { useOrganizationQuery } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import { Checkbox } from '@/ui/components/checkbox'
import { Input } from '@/ui/components/input'
import { authoring } from './api'

/** The sections of a material, each cited or not. A long material is searched by where its sections are. */
const props = defineProps<{ learningId: string; material: { id: string; revision: number; title: string }; cited: readonly string[]; full: boolean }>()
const emit = defineEmits<{ cite: [section: { id: string; locator: string }, cited: boolean] }>()
const i18n = useI18nStore()
/** As many sections are seen at a glance. */
const glance = 8
const { value: sections, message, busy, retry } = useOrganizationQuery(['teach', 'sections', props.learningId, props.material.id, String(props.material.revision)],
  signal => authoring.sections(props.learningId, props.material, signal), 'lectureSectionsLoadError')
const words = ref('')
const named = computed(() => sections.value?.map((section, index) => ({ ...section, name: section.locator || i18n.t('materialSectionNumber', { n: i18n.n(index + 1) }) })) ?? [])
const found = computed(() => {
  const wanted = words.value.trim().toLocaleLowerCase()
  return wanted ? named.value.filter(({ name }) => name.toLocaleLowerCase().includes(wanted)) : named.value
})
</script>

<template>
  <ReadState :value="sections" :message="message" :busy="busy" @retry="retry">
    <div class="grid gap-2">
      <Input v-if="named.length > glance" v-model="words" type="search" dir="auto" :placeholder="i18n.t('citeFind')" :aria-label="i18n.t('citeFind')" />
      <ul class="max-h-72 divide-y overflow-y-auto rounded-lg border" :aria-label="material.title">
        <li v-for="section in found" :key="section.id">
          <label class="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm has-disabled:opacity-60">
            <Checkbox :model-value="cited.includes(section.id)" :disabled="full && !cited.includes(section.id)" @update:model-value="on => emit('cite', section, on === true)" />
            <bdi class="min-w-0 wrap-anywhere" v-bind="i18n.content">{{ section.name }}</bdi>
          </label>
        </li>
        <li v-if="!found.length" class="p-3 text-sm text-muted-foreground">{{ i18n.t('exploreNone') }}</li>
      </ul>
    </div>
  </ReadState>
</template>
