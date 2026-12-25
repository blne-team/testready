<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ChevronDown } from '@lucide/vue'
import { hostedAiMaxTokens, hostedAiProfileLimits as limits, hostedAiReasoningEfforts, type AiProfileSettings } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** How a model is asked, which most never need to change: what is left empty is the provider's own. */
const draft = defineModel<AiProfileSettings>({ required: true })
const { submitted } = defineProps<{ submitted: boolean; disabled: boolean }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
/** Folded, a wrong option would keep the model from being saved without a word. */
const shown = computed({ get: () => open.value || (submitted && !optionsValid(draft.value)), set(value) { open.value = value } })
</script>

<script lang="ts">
const fields = [
  { key: 'maxTokens', label: 'configMaxTokens', range: { min: 1, max: hostedAiMaxTokens }, optional: true, step: 1 },
  { key: 'temperature', label: 'configTemperature', range: limits.temperature, optional: true, step: 'any' },
  { key: 'topP', label: 'workspaceAiTopP', range: limits.topP, optional: true, step: 'any' },
  { key: 'timeoutSeconds', label: 'configTimeout', range: limits.timeoutSeconds, optional: false, step: 1 },
  { key: 'retries', label: 'configRetries', range: limits.retries, optional: false, step: 1 },
] as const
/** Whether an option can be sent to the provider: empty where it may be, or in its range, and whole where it counts. */
const valid = ({ range: { min, max }, optional, step }: typeof fields[number], value: number | null) =>
  value === null ? optional : value >= min && value <= max && (step !== 1 || Number.isInteger(value))
export const optionsValid = (settings: AiProfileSettings) => fields.every(field => valid(field, settings[field.key]))
</script>

<template>
  <Collapsible v-model:open="shown" class="grid gap-4">
    <CollapsibleTrigger as-child>
      <Button variant="ghost" type="button" class="group -mx-3 justify-self-start pointer-coarse:h-11">{{ i18n.t('configAdvancedAI') }}<ChevronDown class="transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" /></Button>
    </CollapsibleTrigger>
    <CollapsibleContent class="grid gap-4 sm:grid-cols-2">
      <p class="text-sm text-muted-foreground sm:col-span-2">{{ i18n.t('workspaceAiModelOptions') }}</p>
      <Field>
        <FieldLabel :for="`${id}-effort`">{{ i18n.t('configReasoningEffort') }}</FieldLabel>
        <NativeSelect :id="`${id}-effort`" v-model="draft.reasoningEffort" :disabled="disabled">
          <NativeSelectOption :value="null">{{ i18n.t('configReasoningOff') }}</NativeSelectOption>
          <NativeSelectOption v-for="effort in hostedAiReasoningEfforts" :key="effort" :value="effort">{{ effort }}</NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field v-for="field in fields" :key="field.key" :data-invalid="!valid(field, draft[field.key]) || undefined">
        <FieldLabel :for="`${id}-${field.key}`">{{ i18n.t(field.label) }}</FieldLabel>
        <Input :id="`${id}-${field.key}`" :model-value="draft[field.key] ?? ''" type="number" class="tabular-nums" :min="field.range.min" :max="field.range.max" :step="field.step" :disabled="disabled"
          :placeholder="field.optional ? i18n.t('workspaceAiAutomatic') : ''" :aria-invalid="!valid(field, draft[field.key])" :aria-describedby="`${id}-${field.key}-note`"
          @update:model-value="value => draft = { ...draft, [field.key]: value === '' ? field.optional ? null : Number.NaN : Number(value) }" />
        <FieldDescription :id="`${id}-${field.key}-note`">{{ i18n.t('commonNumberRange', { min: i18n.n(field.range.min), max: i18n.n(field.range.max) }) }}</FieldDescription>
      </Field>
    </CollapsibleContent>
  </Collapsible>
</template>
