<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { Spinner } from '../components/spinner'

/** What a page or panel shows while its data loads: a spinner with a short label, announced politely. */
defineProps<{ label?: string }>()
const i18n = useI18nStore()
</script>

<template>
  <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
    <Spinner aria-hidden="true" />{{ label ?? i18n.t('commonLoading') }}
  </p>
</template>
