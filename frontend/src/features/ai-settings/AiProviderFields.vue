<script setup lang="ts">
import { computed, useId, watch } from 'vue'
import { aiEndpointError, aiProvidersFor, type AiCapability, type AiProvider, type HostedAiSettingsView } from '@testready/shared'
import { aiEndpointLabel, providerName } from './endpointLabel'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** A profile or media capability's provider and the stored key it connects with; the key decides the endpoint. */
const props = defineProps<{
  snapshot: HostedAiSettingsView
  use: 'text' | AiCapability
  /** After a save or test attempt: a missing key is marked and explained. */
  showErrors?: boolean
}>()
const draft = defineModel<{ provider: AiProvider; credentialId: string }>({ required: true })
const i18n = useI18nStore()
const prefix = useId()
const keys = computed(() => props.snapshot.credentials.filter(key =>
  !aiEndpointError(props.snapshot.endpointPolicy, draft.value.provider, key.endpoint)))
watch(() => draft.value.provider, () => {
  if (!keys.value.some(key => key.id === draft.value.credentialId)) draft.value.credentialId = ''
})
const credential = computed(() => props.snapshot.credentials.find(key => key.id === draft.value.credentialId))
const approved = computed(() => keys.value.some(key => key.id === draft.value.credentialId))
</script>

<template>
  <Field>
    <FieldLabel :for="prefix + '-provider'">{{ i18n.t('workspaceAiProvider') }}</FieldLabel>
    <NativeSelect :id="prefix + '-provider'" v-model="draft.provider">
      <NativeSelectOption v-for="provider in aiProvidersFor(use)" :key="provider" :value="provider">{{ providerName(provider) }}</NativeSelectOption>
    </NativeSelect>
  </Field>
  <Field :data-invalid="(showErrors && !credential) || undefined">
    <FieldLabel :for="prefix + '-credential'">{{ i18n.t('workspaceAiKeyLabel') }}</FieldLabel>
    <NativeSelect :id="prefix + '-credential'" v-model="draft.credentialId" :aria-invalid="showErrors && !credential">
      <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseKey') }}</NativeSelectOption>
      <NativeSelectOption v-for="key in keys" :key="key.id" :value="key.id">
        {{ key.name }} · {{ aiEndpointLabel(key.endpoint) }}
      </NativeSelectOption>
    </NativeSelect>
    <FieldError v-if="showErrors && !credential">{{ i18n.t('workspaceAiKeyRequired') }}</FieldError>
    <FieldError v-else-if="credential && !approved">{{ i18n.t('workspaceAiEndpointUnavailable') }}</FieldError>
    <FieldDescription v-else-if="credential" class="wrap-anywhere">{{ credential.endpoint }}</FieldDescription>
    <FieldDescription v-if="!keys.length">
      <RouterLink :to="{ name: 'manager-ai-keys' }">{{ i18n.t('workspaceAiAddKeyFirst') }}</RouterLink>
    </FieldDescription>
  </Field>
</template>
