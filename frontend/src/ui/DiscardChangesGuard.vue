<script setup lang="ts">
import { ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, type RouteLocationNormalized } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/ui/components/alert-dialog'
import { Button } from '@/ui/components/button'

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
  <AlertDialog :open="!!pending" @update:open="open => open || settle(false)">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ i18n.t('managerDiscardChanges') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ i18n.t('managerDiscardChangesEffect') }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ i18n.t('managerKeepEditing') }}</AlertDialogCancel>
        <Button type="button" variant="destructive" @click="settle(true)">{{ i18n.t('contentDiscard') }}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
