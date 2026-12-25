<script setup lang="ts">
import { ref } from 'vue'
import DraftForm from '@/app/forms/DraftForm.vue'
import type { EditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import SheetContent from '@/ui/overlays/SheetContent.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'

/**
 * Part of a record (`useEditedPart`) edited beside its page. Closing it with changes that are not saved asks first, so
 * nothing typed is lost by a slip.
 */
const props = defineProps<{ title: string; description?: string; part: EditedPart; valid: boolean; locked?: boolean; fresh?: boolean }>()
defineSlots<{ default: (props: { submitted: boolean }) => unknown; actions?: () => unknown }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const { boardWide: wide } = useLayoutBreakpoints()
const asking = ref(false)
function close() {
  if (props.part.busy.value) return
  if (props.part.dirty.value) asking.value = true
  else open.value = false
}
function drop() {
  props.part.discard()
  asking.value = false
  open.value = false
}
</script>

<template>
  <Sheet :open="open" @update:open="shown => { if (!shown) close() }">
    <SheetContent :side="wide ? 'right' : 'bottom'" class="gap-0 p-0" :class="wide ? 'w-full sm:max-w-xl' : 'h-[90dvh] rounded-t-xl'">
      <SheetHeader class="border-b pe-12">
        <SheetTitle>{{ title }}</SheetTitle>
        <SheetDescription :class="!description && 'sr-only'">{{ description ?? title }}</SheetDescription>
      </SheetHeader>
      <!-- Here the form's buttons keep to the end of the sheet, which has no navigation below it as a page has. -->
      <div class="min-h-0 flex-1 overflow-y-auto px-4 pt-4 [&_form>.sticky]:bottom-0! [&_form>.sticky]:mb-0!">
        <DraftForm :part="part" :valid="valid" :locked="locked" :fresh="fresh">
          <template #default="{ submitted }"><slot :submitted="submitted" /></template>
          <template v-if="$slots.actions" #actions><slot name="actions" /></template>
        </DraftForm>
      </div>
    </SheetContent>
  </Sheet>
  <ConfirmAction v-model:open="asking" destructive :title="i18n.t('commonDiscardChangesTitle')" :description="i18n.t('commonDiscardChangesEffect')" :cancel-label="i18n.t('commonKeepEditing')" :confirm-label="i18n.t('commonDiscardChanges')" @confirm="drop" />
</template>
