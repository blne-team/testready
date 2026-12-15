<script setup lang="ts">
import { computed } from 'vue'
import { ConfigProvider, TooltipProvider } from 'reka-ui'
import AppShell from '@/app/AppShell.vue'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/** reka-ui components read the reading direction from here, so menus, tabs and groups mirror in right-to-left locales. */
const i18n = useI18nStore()
const dir = computed(() => localeDirection(i18n.locale))
/** How long the pointer rests on a control before its tooltip shows, for every tooltip of the app. */
const tooltipDelayMs = 300
</script>

<template>
  <ConfigProvider :dir="dir">
    <TooltipProvider :delay-duration="tooltipDelayMs">
      <AppShell />
    </TooltipProvider>
  </ConfigProvider>
</template>
