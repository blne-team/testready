<script setup lang="ts">
import { computed } from 'vue'
import type { PaidContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import DialogContent from '@/ui/DialogContent.vue'

/**
 * What opening paid content shows (`PaidContent`): that it belongs to the paid course, and the note its collection's staff
 * wrote on how to get access. Open while `paid` holds the content's note; closing clears it.
 */
const paid = defineModel<PaidContent | null>({ required: true })
const i18n = useI18nStore()
const open = computed({ get: () => paid.value !== null, set: value => { if (!value) paid.value = null } })
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('paidContentTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('paidContentBody') }}</DialogDescription>
      </DialogHeader>
      <p v-if="paid?.note" class="text-sm whitespace-pre-line wrap-anywhere" v-bind="i18n.content">{{ paid.note }}</p>
      <DialogFooter>
        <DialogClose as-child><Button>{{ i18n.t('close') }}</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
