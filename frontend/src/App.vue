<script setup lang="ts">
import { computed } from 'vue'
import { ConfigProvider, TooltipProvider } from 'reka-ui'
import AppShell from '@/app/shell/AppShell.vue'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/** reka-ui components read the reading direction from here, so menus, tabs and groups mirror in right-to-left locales. */
const i18n = useI18nStore()
const dir = computed(() => localeDirection(i18n.locale))
/** What reka-ui tells assistive technology of its own controls, in the interface language; it fills in `{page}`. */
const translations = computed(() => ({
  paginationLabel: i18n.t('paginationLabel'), paginationPrev: i18n.t('paginationPrevious'), paginationNext: i18n.t('paginationNext'),
  paginationPage: i18n.t('paginationPage', { page: '{page}' }),
}))
/** How long the pointer rests on a control before its tooltip shows, for every tooltip of the app. */
const tooltipDelayMs = 300
</script>

<template>
  <ConfigProvider :dir="dir" :translations="translations">
    <TooltipProvider :delay-duration="tooltipDelayMs">
      <AppShell />
    </TooltipProvider>
  </ConfigProvider>
</template>
