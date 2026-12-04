<script setup lang="ts">
import { PanelLeft } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { useSidebar } from '@/ui/components/sidebar'

/** Opens and closes the area's sidebar: folds it to icons on wider screens, opens it as a sheet on phones. */
const i18n = useI18nStore()
const { isMobile, open, openMobile, toggleSidebar } = useSidebar()
</script>

<template>
  <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('navToggleSidebar')"
    :aria-expanded="isMobile ? openMobile : open" @click="toggleSidebar">
    <PanelLeft class="rtl:rotate-180" aria-hidden="true" />
  </Button>
</template>
