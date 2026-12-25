<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/controls/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import type { EditedPart } from './useEditedPart'

/**
 * The form of one part of a record (`useEditedPart`): its fields, and saving them, which first asks whether they are
 * `valid`. Someone who may only read it (`locked`) sees the fields and saves nothing. `fresh` is a part not saved yet. A form
 * that shows a part of itself by the address says which addresses are the `sameView`, so that going between them keeps the draft.
 */
const props = defineProps<{ part: EditedPart; valid: boolean; locked?: boolean; fresh?: boolean; saveLabel?: string; sameView?: InstanceType<typeof DiscardChangesGuard>['$props']['sameView'] }>()
defineSlots<{ default: (props: { submitted: boolean }) => unknown; actions?: () => unknown }>()
const i18n = useI18nStore()
const { dirty, busy, message, overtaken } = props.part
const submitted = ref(false)
watch(dirty, changed => { if (!changed) submitted.value = false })
function submit() {
  submitted.value = true
  if (props.valid && (dirty.value || props.fresh)) props.part.save()
}
</script>

<template>
  <form class="grid gap-6" :aria-busy="busy" novalidate @submit.prevent="submit">
    <DiscardChangesGuard :dirty="dirty" :same-view="sameView" />
    <WorkspaceNotice v-if="overtaken" :text="i18n.t('settingsOvertaken')" />
    <slot :submitted="submitted" />
    <div v-if="!locked" class="sticky bottom-0 grid gap-3 border-t bg-background py-4 max-md:bottom-(--phone-navigation-height) lg:-mb-5">
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      <div class="flex flex-wrap gap-2 max-md:pe-16">
        <Button type="submit" :disabled="busy || (!dirty && !fresh)"><Spinner v-if="busy" aria-hidden="true" />{{ saveLabel ?? i18n.t('learningSave') }}</Button>
        <Button v-if="dirty" type="button" variant="ghost" :disabled="busy" @click="part.discard">{{ i18n.t('commonDiscardChanges') }}</Button>
        <slot v-else name="actions" />
      </div>
    </div>
  </form>
</template>
