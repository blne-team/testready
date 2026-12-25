<script setup lang="ts">
import { useId } from 'vue'
import { aiSystemPromptLimits, type AiConfiguration } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useOrganization } from '@/app/access/organization'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { aiApi } from '../api'
import { useAiPart } from '../useAi'

/** What the organization tells its AI before every request. */
const props = defineProps<{ ai: AiConfiguration }>()
const i18n = useI18nStore()
const id = useId()
const locked = !useOrganization().may('ai.config.write')
const part = useAiPart(() => props.ai, ({ systemPrompt }) => ({ systemPrompt }), ({ systemPrompt }, revision, signal) => aiApi.saveSystemPrompt({ systemPrompt: systemPrompt.trim(), revision }, signal))
const { draft, busy } = part
</script>

<template>
  <DraftForm :part="part" valid :locked="locked">
    <Field>
      <FieldLabel :for="`${id}-text`" class="sr-only">{{ i18n.t('aiSystemPromptLabel') }}</FieldLabel>
      <FieldDescription :id="`${id}-hint`">{{ i18n.t('aiSystemPromptDescription') }}</FieldDescription>
      <Textarea :id="`${id}-text`" v-model="draft.systemPrompt" dir="auto" class="field-sizing-content max-h-[50dvh] min-h-48" :maxlength="aiSystemPromptLimits.chars" :readonly="locked" :disabled="busy" :aria-describedby="`${id}-hint ${id}-count`" />
      <p :id="`${id}-count`" class="text-end text-sm text-muted-foreground tabular-nums"><span class="sr-only">{{ i18n.t('aiSystemPromptLength') }} </span>{{ i18n.n(draft.systemPrompt.length) }} / {{ i18n.n(aiSystemPromptLimits.chars) }}</p>
    </Field>
  </DraftForm>
</template>
