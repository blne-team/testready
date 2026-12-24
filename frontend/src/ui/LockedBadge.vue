<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

/** Marks content a learner may know of and cannot open, whatever the reason (`LockedContent`). */
const i18n = useI18nStore()
</script>

<template>
  <Badge variant="secondary" class="shrink-0 gap-1"><Lock aria-hidden="true" />{{ i18n.t('courseLocked') }}</Badge>
</template>
