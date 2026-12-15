<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { computed, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiSystemPromptLimits, type HostedAiSettingsView } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import TutorTrial from '@/tutor/TutorTrial.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import PageHeader from '@/ui/PageHeader.vue'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { aiApi } from './api'

/**
 * The site's system prompt, sent first with every AI request the site makes; AI configuration editors write it and try
 * the draft on the tutor before saving it.
 */
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const { draft, dirty, reset, commit } = useDraft(() => props.snapshot.systemPrompt)
/** The draft the tutor trial answers with, in place of the saved system prompt. */
const trial = computed(() => ({ systemPrompt: draft.value }))

function save() {
  if (!dirty.value) return
  void run(async signal => {
    const view = await aiApi.systemPrompt({ revision: props.snapshot.revision, systemPrompt: draft.value }, signal)
    if (signal.aborted) return
    emit('saved', view)
    commit(view.systemPrompt)
    toast.success(i18n.t('aiSystemPromptSaved'))
  }, 'workspaceAiSaveError')
}
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <PageHeader :title="i18n.t('aiSystemPromptTitle')" :description="i18n.t('aiSystemPromptDescription')" />
    <DiscardChangesGuard :dirty="canEdit && dirty" />
    <form class="grid min-w-0 gap-4" :aria-busy="busy" novalidate @submit.prevent="save">
      <div class="grid gap-3">
        <Field v-if="canEdit">
          <FieldLabel :for="id">{{ i18n.t('aiSystemPromptLabel') }}</FieldLabel>
          <Textarea :id="id" v-model="draft" rows="6" class="min-h-44 max-h-[60svh]" :maxlength="aiSystemPromptLimits.chars" :disabled="busy"
            :aria-describedby="`${id}-count`" />
          <FieldDescription :id="`${id}-count`" class="tabular-nums">
            {{ i18n.t('contentCount', { used: i18n.n(draft.length), limit: i18n.n(aiSystemPromptLimits.chars) }) }}
          </FieldDescription>
        </Field>
        <p v-else-if="snapshot.systemPrompt" class="text-sm wrap-anywhere whitespace-pre-wrap">{{ snapshot.systemPrompt }}</p>
        <p v-else class="text-sm text-muted-foreground">{{ i18n.t('aiSystemPromptNone') }}</p>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
          <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
        </WorkspaceNotice>
      </div>
      <div v-if="canEdit" class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !dirty">{{ i18n.t('aiSystemPromptSave') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </form>
    <Collapsible v-if="canEdit" :unmount-on-hide="false" class="border-y py-2">
      <CollapsibleTrigger as-child>
        <Button type="button" variant="ghost" class="group w-full justify-between">
          {{ i18n.t('aiSystemPromptTryTitle') }}
          <ChevronDown class="group-data-[state=open]:rotate-180" aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent class="px-3 py-4 data-[state=closed]:hidden">
        <TutorTrial :draft="trial" :hint="i18n.t('aiSystemPromptTryHint')" />
      </CollapsibleContent>
    </Collapsible>
  </section>
</template>
