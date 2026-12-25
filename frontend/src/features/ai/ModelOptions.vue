<script setup lang="ts">
import { ref, useId } from 'vue'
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
defineProps<{ disabled: boolean }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
const fields = [
  { key: 'maxTokens', label: 'configMaxTokens', range: { min: 1, max: hostedAiMaxTokens }, optional: true, step: 1 },
  { key: 'temperature', label: 'configTemperature', range: limits.temperature, optional: true, step: 'any' },
  { key: 'topP', label: 'workspaceAiTopP', range: limits.topP, optional: true, step: 'any' },
  { key: 'timeoutSeconds', label: 'configTimeout', range: limits.timeoutSeconds, optional: false, step: 1 },
  { key: 'retries', label: 'configRetries', range: limits.retries, optional: false, step: 1 },
] as const
</script>

<script lang="ts">
const within = (value: number | null, { min, max }: { min: number; max: number }) => value === null || (value >= min && value <= max)
/** Whether each option is one the provider can be sent. */
export const optionsValid = ({ maxTokens, temperature, topP, timeoutSeconds, retries }: AiProfileSettings) => within(maxTokens, { min: 1, max: hostedAiMaxTokens }) && (maxTokens === null || Number.isInteger(maxTokens))
  && within(temperature, limits.temperature) && within(topP, limits.topP) && Number.isInteger(timeoutSeconds) && within(timeoutSeconds, limits.timeoutSeconds) && Number.isInteger(retries) && within(retries, limits.retries)
</script>

<template>
  <Collapsible v-model:open="open" class="grid gap-4">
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
      <Field v-for="field in fields" :key="field.key" :data-invalid="!within(draft[field.key], field.range) || undefined">
        <FieldLabel :for="`${id}-${field.key}`">{{ i18n.t(field.label) }}</FieldLabel>
        <Input :id="`${id}-${field.key}`" :model-value="draft[field.key] ?? ''" type="number" class="tabular-nums" :min="field.range.min" :max="field.range.max" :step="field.step" :disabled="disabled"
          :placeholder="field.optional ? i18n.t('workspaceAiAutomatic') : ''" :aria-invalid="!within(draft[field.key], field.range)" :aria-describedby="`${id}-${field.key}-note`"
          @update:model-value="value => draft = { ...draft, [field.key]: value === '' ? field.optional ? null : Number.NaN : Number(value) }" />
        <FieldDescription :id="`${id}-${field.key}-note`">{{ i18n.t('commonNumberRange', { min: i18n.n(field.range.min), max: i18n.n(field.range.max) }) }}</FieldDescription>
      </Field>
    </CollapsibleContent>
  </Collapsible>
</template>
