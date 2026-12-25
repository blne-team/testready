<script setup lang="ts">
import { computed, useId } from 'vue'
import { Plus } from '@lucide/vue'
import { aiEndpointError, type AiConfiguration, type AiProvider } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import AddKeyDialog from './AddKeyDialog.vue'
import { useOrganization } from '@/app/access/organization'

/** Which of the keys that fit `provider` something runs on, or a new one. */
const key = defineModel<string>({ required: true })
const props = defineProps<{ ai: AiConfiguration; provider: AiProvider; submitted: boolean; disabled: boolean }>()
const i18n = useI18nStore()
const id = useId()
const organization = useOrganization()
const fitting = computed(() => props.ai.credentials.filter(entry => !aiEndpointError(props.ai.endpointPolicy, props.provider, entry.endpoint)))
const chosen = computed(() => fitting.value.find(entry => entry.id === key.value))
</script>

<template>
  <Field :data-invalid="(submitted && !chosen) || undefined">
    <FieldLabel :for="`${id}-key`">{{ i18n.t('workspaceAiKeyLabel') }}</FieldLabel>
    <div class="flex flex-wrap gap-2">
      <NativeSelect v-if="fitting.length" :id="`${id}-key`" v-model="key" class="min-w-0 flex-1 basis-40" :disabled="disabled" :aria-invalid="submitted && !chosen" :aria-describedby="`${id}-note`">
        <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseKey') }}</NativeSelectOption>
        <NativeSelectOption v-for="entry in fitting" :key="entry.id" :value="entry.id">{{ entry.name }}</NativeSelectOption>
      </NativeSelect>
      <AddKeyDialog v-if="organization.may('ai.config.write')" :ai="ai" :provider="provider" @added="added => key = added">
        <Button type="button" variant="outline" class="pointer-coarse:h-11" :disabled="disabled"><Plus aria-hidden="true" />{{ i18n.t('aiKeyNew') }}</Button>
      </AddKeyDialog>
    </div>
    <FieldError v-if="submitted && !chosen" :id="`${id}-note`">{{ i18n.t('workspaceAiKeyRequired') }}</FieldError>
    <FieldDescription v-else :id="`${id}-note`" dir="ltr" class="rtl:text-end wrap-anywhere">{{ chosen?.endpoint }}</FieldDescription>
  </Field>
</template>
