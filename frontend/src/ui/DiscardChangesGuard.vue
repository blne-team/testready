<script setup lang="ts">
import { ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, type RouteLocationNormalized } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from './ConfirmAction.vue'

/**
 * Holds navigation that would discard an editor's unsaved draft until the user chooses in an alert dialog. Route updates
 * for which `sameView` returns true keep the editor open and pass without asking.
 */
const props = defineProps<{ dirty: boolean; sameView?: (to: RouteLocationNormalized, from: RouteLocationNormalized) => boolean }>()
const i18n = useI18nStore()
const pending = ref<((discard: boolean) => void) | null>(null)

function ask() {
  if (!props.dirty) return true
  pending.value?.(false)
  return new Promise<boolean>(resolve => { pending.value = resolve })
}

function settle(discard: boolean) {
  const resolve = pending.value
  pending.value = null
  resolve?.(discard)
}

onBeforeRouteLeave(ask)
onBeforeRouteUpdate((to, from) => props.sameView?.(to, from) || ask())
</script>

<template>
  <ConfirmAction :open="!!pending" :title="i18n.t('managerDiscardChanges')" :description="i18n.t('managerDiscardChangesEffect')"
    :cancel-label="i18n.t('managerKeepEditing')" :confirm-label="i18n.t('contentDiscard')" destructive
    @update:open="open => { if (!open) settle(false) }" @confirm="settle(true)" />
</template>
