<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { ref, useId } from 'vue'
import { aiFieldLimits, hostedAiMaxTokens, hostedAiProfileLimits as limits, hostedAiReasoningEfforts, type HostedAiProfileInput } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** After a save or test attempt (`showErrors`), a missing model is marked and explained. */
defineProps<{ models: string[]; canDiscover: boolean; discoverDisabled: boolean; discoveryEmpty: boolean; showErrors?: boolean }>()
const emit = defineEmits<{ discover: [] }>()
const draft = defineModel<HostedAiProfileInput>({ required: true })
const i18n = useI18nStore()
const titleId = useId()
/** Advanced fields stay mounted while closed and open when one of them fails validation. */
const advancedOpen = ref(false)

/** Optional numeric settings are null when left empty, which keeps the provider's default. */
const optionalNumber = (value: string | number) => value === '' ? null : Number(value)
</script>

<template>
  <FieldSet class="min-w-0 gap-2">
    <FieldLegend :id="titleId">{{ i18n.t('workspaceAiModelSettings') }}</FieldLegend>
    <FieldGroup class="gap-3">
      <Field>
        <FieldLabel :for="titleId + '-model'">{{ i18n.t('configSectionModel') }}</FieldLabel>
        <div class="flex flex-wrap gap-2">
          <Input :id="titleId + '-model'" class="min-w-0 flex-[1_1_14rem]" :model-value="draft.model" :placeholder="i18n.t('configEnterModel')"
            autocomplete="off" autocapitalize="off" spellcheck="false" :maxlength="aiFieldLimits.modelChars" :aria-invalid="showErrors && !draft.model"
            @update:model-value="draft.model = String($event).trim()" />
          <Button v-if="canDiscover" variant="outline" type="button" :disabled="discoverDisabled" @click="emit('discover')">{{ i18n.t('configFetchModels') }}</Button>
        </div>
        <FieldError v-if="showErrors && !draft.model">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <template v-if="canDiscover">
        <Field v-if="models.length">
          <FieldLabel :for="titleId + '-discovered'">{{ i18n.t('workspaceAiDiscoveredModels') }}</FieldLabel>
          <NativeSelect :id="titleId + '-discovered'" :model-value="models.includes(draft.model) ? draft.model : ''"
            @update:model-value="value => { if (value) draft.model = String(value) }">
            <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseModel') }}</NativeSelectOption>
            <NativeSelectOption v-for="model in models" :key="model" :value="model">{{ model }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <FieldDescription v-if="discoveryEmpty" role="status">{{ i18n.t('workspaceAiModelsEmpty') }}</FieldDescription>
      </template>
      <Collapsible v-model:open="advancedOpen" :unmount-on-hide="false" class="grid gap-4">
        <CollapsibleTrigger as-child>
          <Button variant="ghost" type="button" class="group w-full justify-between whitespace-normal">
            {{ i18n.t('configAdvancedAI') }}
            <ChevronDown class="transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent class="grid gap-4 sm:grid-cols-2 data-[state=closed]:hidden" @invalid.capture="advancedOpen = true">
          <Field>
            <FieldLabel :for="titleId + '-reasoning'">{{ i18n.t('configReasoningEffort') }}</FieldLabel>
            <NativeSelect :id="titleId + '-reasoning'" v-model="draft.reasoningEffort">
              <NativeSelectOption :value="null">{{ i18n.t('configReasoningOff') }}</NativeSelectOption>
              <NativeSelectOption v-for="level in hostedAiReasoningEfforts" :key="level" :value="level">{{ level }}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel :for="titleId + '-tokens'">{{ i18n.t('configMaxTokens') }}</FieldLabel>
            <Input :id="titleId + '-tokens'" :model-value="draft.maxTokens ?? ''" type="number" min="1" :max="hostedAiMaxTokens"
              :placeholder="i18n.t('workspaceAiAutomatic')" :aria-describedby="titleId + '-tokens-hint'" @update:model-value="draft.maxTokens = optionalNumber($event)" />
            <FieldDescription :id="titleId + '-tokens-hint'">{{ i18n.t('configMaxTokensHint') }}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel :for="titleId + '-temperature'">{{ i18n.t('configTemperature') }}</FieldLabel>
            <Input :id="titleId + '-temperature'" :model-value="draft.temperature ?? ''" type="number" :min="limits.temperature.min" :max="limits.temperature.max" step="any"
              :placeholder="i18n.t('configReasoningOff')" @update:model-value="draft.temperature = optionalNumber($event)" />
          </Field>
          <Field>
            <FieldLabel :for="titleId + '-top-p'">{{ i18n.t('workspaceAiTopP') }}</FieldLabel>
            <Input :id="titleId + '-top-p'" :model-value="draft.topP ?? ''" type="number" :min="limits.topP.min" :max="limits.topP.max" step="any"
              :placeholder="i18n.t('configReasoningOff')" @update:model-value="draft.topP = optionalNumber($event)" />
          </Field>
          <Field>
            <FieldLabel :for="titleId + '-timeout'">{{ i18n.t('configTimeout') }}</FieldLabel>
            <Input :id="titleId + '-timeout'" v-model="draft.timeoutSeconds" type="number" :min="limits.timeoutSeconds.min" :max="limits.timeoutSeconds.max" required />
          </Field>
          <Field>
            <FieldLabel :for="titleId + '-retries'">{{ i18n.t('configRetries') }}</FieldLabel>
            <Input :id="titleId + '-retries'" v-model="draft.retries" type="number" :min="limits.retries.min" :max="limits.retries.max" required />
          </Field>
          <FieldDescription class="sm:col-span-2">{{ i18n.t('workspaceAiModelOptions') }}</FieldDescription>
        </CollapsibleContent>
      </Collapsible>
    </FieldGroup>
  </FieldSet>
</template>
