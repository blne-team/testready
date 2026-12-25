<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import BackLink from './BackLink.vue'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from '../components/breadcrumb'

/** A place above the page: where it is, and its name. */
export interface Crumb { to: RouteLocationRaw; label: string }

/**
 * The way from the area's page down to this one, whose own name is its title: every place above it, or, with only one of
 * them or on a phone, the link back to the nearest. `inline` when the title follows on the same line.
 */
const props = defineProps<{ trail: readonly Crumb[]; inline?: boolean }>()
const i18n = useI18nStore()
const deep = computed(() => props.trail.length > 1)
const parent = computed(() => props.trail.at(-1))
</script>

<template>
  <BackLink v-if="parent" :class="deep && 'sm:hidden'" :to="parent.to" :label="parent.label" />
  <Breadcrumb v-if="deep" class="min-w-0 max-sm:hidden" :aria-label="i18n.t('pathHere')">
    <BreadcrumbList class="flex-nowrap">
      <template v-for="(crumb, index) in trail" :key="crumb.label">
        <BreadcrumbItem class="min-w-0">
          <BreadcrumbLink as-child><RouterLink class="inline-block min-h-6 max-w-56 truncate rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none" :to="crumb.to"><bdi>{{ crumb.label }}</bdi></RouterLink></BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator v-if="inline || index < trail.length - 1" class="shrink-0 rtl:rotate-180" />
      </template>
    </BreadcrumbList>
  </Breadcrumb>
</template>
