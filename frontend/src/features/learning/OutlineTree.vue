<script setup lang="ts" generic="M extends ModuleSummary, L extends LectureSummary">
import { computed } from 'vue'
import type { LectureSummary, ModuleSummary } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { SidebarMenu, SidebarMenuItem } from '@/ui/components/sidebar'
import { syllabusModules } from './outline'

/**
 * A learning's outline, the one way it is shown: each module in syllabus order, named by the `module` slot (its title by
 * default), with its lectures in order, each drawn by the `lecture` slot. In Learning's sidebar (`sidebar`) it is the
 * sidebar's menus; elsewhere (the overview on phones, the editor) a bordered list.
 */
const props = defineProps<{ modules: M[]; lectures: L[]; sidebar?: boolean }>()
defineSlots<{
  module?: (props: { module: M }) => unknown
  lecture: (props: { lecture: L }) => unknown
}>()
const i18n = useI18nStore()
const outline = computed(() => syllabusModules(props.modules, props.lectures))
</script>

<template>
  <template v-if="sidebar">
    <div v-for="module in outline" :key="module.id">
      <slot name="module" :module="module">
        <h3 class="px-2 py-1 text-xs font-semibold text-sidebar-foreground group-data-[collapsible=icon]:hidden" v-bind="i18n.content">{{ module.title }}</h3>
      </slot>
      <SidebarMenu>
        <SidebarMenuItem v-for="lecture in module.lectures" :key="lecture.id"><slot name="lecture" :lecture="lecture" /></SidebarMenuItem>
      </SidebarMenu>
    </div>
  </template>
  <p v-else-if="!modules.length" class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
  <ol v-else class="divide-y rounded-lg border">
    <li v-for="module in outline" :key="module.id" class="min-w-0 p-4">
      <slot name="module" :module="module">
        <h3 class="text-sm font-semibold wrap-anywhere" v-bind="i18n.content">{{ module.title }}</h3>
      </slot>
      <ol class="mt-2 grid gap-1 border-s ps-3">
        <li v-for="lecture in module.lectures" :key="lecture.id"><slot name="lecture" :lecture="lecture" /></li>
      </ol>
    </li>
  </ol>
</template>
