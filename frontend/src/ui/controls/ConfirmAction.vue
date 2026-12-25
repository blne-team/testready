<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/ui/components/alert-dialog'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'

/**
 * Confirms a consequential action (suspend, revoke, remove, withdraw, archive) in an alert dialog. The dialog stays open
 * while the action runs and shows its error; the caller closes it by calling `done` after success.
 */
defineProps<{ title: string; description: string; target?: string; confirmLabel: string; cancelLabel?: string; destructive?: boolean; busy?: boolean; error?: string | null }>()
const emit = defineEmits<{ confirm: [done: () => void] }>()
const open = defineModel<boolean>('open', { default: false })
const i18n = useI18nStore()
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogTrigger v-if="$slots.default" as-child>
      <slot />
    </AlertDialogTrigger>
    <AlertDialogContent @escape-key-down="busy && $event.preventDefault()">
      <AlertDialogHeader>
        <AlertDialogTitle class="wrap-anywhere">{{ title }}</AlertDialogTitle>
        <AlertDialogDescription>
          <bdi v-if="target" class="block font-medium wrap-break-word text-foreground">{{ target }}</bdi>
          {{ description }}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <WorkspaceNotice v-if="error" tone="error" :text="error" />
      <AlertDialogFooter>
        <AlertDialogCancel :disabled="busy">{{ cancelLabel ?? i18n.t('commonCancel') }}</AlertDialogCancel>
        <Button type="button" :variant="destructive ? 'destructive' : 'default'" :disabled="busy" @click="emit('confirm', () => { open = false })">
          <Spinner v-if="busy" aria-hidden="true" />{{ confirmLabel }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
