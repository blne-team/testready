<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/ui/components/breadcrumb'
import { useI18nStore } from '@/i18n/store'

/** The way back to Learning: each parent links, and the current page closes the trail. On phones the middle folds away. */
defineProps<{ trail: { label: string; to: RouteLocationRaw; lang?: string }[]; current: string; currentLang?: string }>()
const i18n = useI18nStore()
</script>

<template>
  <Breadcrumb :aria-label="i18n.t('learningPath')">
    <BreadcrumbList class="flex-nowrap">
      <template v-for="(step, index) in trail" :key="index">
        <BreadcrumbItem class="min-w-0" :class="{ 'max-md:hidden': index > 0 }">
          <BreadcrumbLink as-child><RouterLink :to="step.to" :lang="step.lang" dir="auto" class="block truncate">{{ step.label }}</RouterLink></BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator :class="{ 'max-md:hidden': index > 0 }" class="rtl:rotate-180" />
      </template>
      <BreadcrumbItem class="min-w-0">
        <BreadcrumbPage class="block truncate font-medium" :lang="currentLang" dir="auto">{{ current }}</BreadcrumbPage>
      </BreadcrumbItem>
    </BreadcrumbList>
  </Breadcrumb>
</template>
