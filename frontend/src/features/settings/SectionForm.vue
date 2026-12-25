<script setup lang="ts">
import { ref, watch } from 'vue'
import type { SettingsSection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import type { SectionDraft } from './useSettings'

/** The form of one section: its fields, and saving them, which first asks whether they are `valid`. */
const props = defineProps<{ section: Pick<SectionDraft<SettingsSection>, 'dirty' | 'busy' | 'message' | 'overtaken' | 'save' | 'discard'>; valid: boolean }>()
defineSlots<{ default: (props: { submitted: boolean }) => unknown }>()
const i18n = useI18nStore()
const { dirty, busy, message, overtaken } = props.section
const submitted = ref(false)
watch(dirty, changed => { if (!changed) submitted.value = false })
function submit() {
  submitted.value = true
  if (props.valid && dirty.value) props.section.save()
}
</script>

<template>
  <form class="grid gap-6" :aria-busy="busy" novalidate @submit.prevent="submit">
    <DiscardChangesGuard :dirty="dirty" />
    <WorkspaceNotice v-if="overtaken" :text="i18n.t('settingsOvertaken')" />
    <slot :submitted="submitted" />
    <div class="sticky bottom-0 grid gap-3 border-t bg-background py-4 max-md:bottom-16 lg:-mb-5">
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !dirty"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('learningSave') }}</Button>
        <Button v-if="dirty" type="button" variant="ghost" :disabled="busy" @click="section.discard">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </div>
  </form>
</template>
