<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'
import {
  aiEndpointLabel, allowsAiEndpoint, hostedAiProviderIds, hostedAiProviders, normalizeAiEndpoint, suggestedAiEndpoints,
  type HostedAiSettings, type HostedAiSettingsView,
} from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'

const props = defineProps<{
  snapshot: HostedAiSettingsView
  draft: HostedAiSettings
  addingKey: boolean
  canEdit: boolean
}>()
const emit = defineEmits<{
  provider: [HostedAiSettings['provider']]
  endpoint: [string]
  credential: [string]
}>()
const keyName = defineModel<string>('keyName', { required: true })
const apiKey = defineModel<string>('apiKey', { required: true })
const i18n = useI18nStore()
const prefix = useId()
const showKey = ref(false)
const keys = computed(() => props.snapshot.credentials.filter(key => key.endpoint === props.draft.endpoint))
const deploymentKeys = computed(() => keys.value.filter(key => key.source === 'deployment'))
const savedKeys = computed(() => keys.value.filter(key => key.source === 'stored'))
const policy = computed(() => props.snapshot.endpointPolicy)
const approved = computed(() => !!props.draft.endpoint && allowsAiEndpoint(policy.value, props.draft.endpoint))
const suggestions = computed(() => props.draft.provider === 'workers-ai' ? []
  : suggestedAiEndpoints(props.draft.provider, policy.value, props.snapshot.credentials.map(key => key.endpoint)))
const endpointText = ref(props.draft.endpoint ?? '')
const endpointInvalid = ref(false)
watch(() => props.draft.endpoint, value => {
  endpointText.value = value ?? ''
  endpointInvalid.value = false
})

/** Any-endpoint deployments accept a typed base URL; it is normalized and checked before it becomes the draft's endpoint. */
function enterEndpoint() {
  const endpoint = normalizeAiEndpoint(endpointText.value)
  endpointInvalid.value = !endpoint
  if (endpoint && endpoint !== props.draft.endpoint) emit('endpoint', endpoint)
  else if (endpoint) endpointText.value = endpoint
}
const selectedKey = computed(() => keys.value.some(key => key.id === props.draft.credentialId))

const endpointLabel = aiEndpointLabel

watch(apiKey, value => {
  if (!value) showKey.value = false
})
</script>

<template>
  <FieldSet>
    <FieldLegend :id="prefix + '-title'">{{ i18n.t('workspaceAiConnection') }}</FieldLegend>
    <FieldGroup>
      <Field>
        <FieldLabel :for="prefix + '-provider'">{{ i18n.t('workspaceAiProvider') }}</FieldLabel>
        <NativeSelect :id="prefix + '-provider'" :model-value="draft.provider"
          @update:model-value="value => emit('provider', value as HostedAiSettings['provider'])">
          <NativeSelectOption v-for="provider in hostedAiProviderIds" :key="provider" :value="provider">
            {{ provider === 'openai-compatible' ? i18n.t('workspaceAiOpenAiCompatible') : hostedAiProviders[provider].name }}
          </NativeSelectOption>
        </NativeSelect>
        <FieldDescription v-if="draft.provider === 'workers-ai' && !snapshot.workersAiAvailable">{{ i18n.t('workspaceAiWorkersSetup') }}</FieldDescription>
      </Field>

      <template v-if="draft.provider !== 'workers-ai'">
        <FieldDescription v-if="!policy.any && !policy.endpoints.length">{{ i18n.t('workspaceAiEndpointSetup') }}</FieldDescription>
        <Field v-if="policy.any" :data-invalid="endpointInvalid || undefined">
          <FieldLabel :for="prefix + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</FieldLabel>
          <Input :id="prefix + '-endpoint'" v-model="endpointText" type="url" inputmode="url" required :list="prefix + '-endpoints'"
            placeholder="https://" :aria-invalid="endpointInvalid" :aria-describedby="prefix + '-endpoint-hint'"
            @change="enterEndpoint" @keydown.enter.prevent="enterEndpoint" />
          <datalist :id="prefix + '-endpoints'">
            <option v-for="endpoint in suggestions" :key="endpoint" :value="endpoint">{{ endpointLabel(endpoint) }}</option>
          </datalist>
          <FieldError v-if="endpointInvalid" :id="prefix + '-endpoint-hint'">{{ i18n.t('workspaceAiEndpointInvalid') }}</FieldError>
          <FieldDescription v-else :id="prefix + '-endpoint-hint'">{{ i18n.t('workspaceAiEndpointHint') }}</FieldDescription>
        </Field>
        <Field v-else-if="policy.endpoints.length || draft.endpoint">
          <FieldLabel :for="prefix + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</FieldLabel>
          <NativeSelect :id="prefix + '-endpoint'" :model-value="draft.endpoint ?? ''" required
            @update:model-value="value => emit('endpoint', String(value))">
            <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseEndpoint') }}</NativeSelectOption>
            <NativeSelectOption v-if="draft.endpoint && !approved" :value="draft.endpoint" disabled>{{ draft.endpoint }}</NativeSelectOption>
            <NativeSelectOption v-for="endpoint in policy.endpoints" :key="endpoint" :value="endpoint">{{ endpointLabel(endpoint) }}</NativeSelectOption>
          </NativeSelect>
          <FieldDescription v-if="draft.endpoint && endpointLabel(draft.endpoint) !== draft.endpoint">{{ draft.endpoint }}</FieldDescription>
          <FieldError v-if="draft.endpoint && !approved">{{ i18n.t('workspaceAiEndpointUnavailable') }}</FieldError>
        </Field>

        <template v-if="approved">
          <Field>
            <FieldLabel :for="prefix + '-credential'">{{ i18n.t('workspaceAiKeyLabel') }}</FieldLabel>
            <NativeSelect :id="prefix + '-credential'" :model-value="addingKey ? 'new' : (draft.credentialId ?? '')" required
              @update:model-value="value => emit('credential', String(value))">
              <NativeSelectOption value="" disabled>{{ i18n.t('workspaceAiChooseKey') }}</NativeSelectOption>
              <NativeSelectOption v-if="draft.credentialId && !selectedKey" :value="draft.credentialId" disabled>{{ i18n.t('workspaceAiKeyUnavailable') }}</NativeSelectOption>
              <NativeSelectOptGroup v-if="deploymentKeys.length" :label="i18n.t('workspaceAiDeploymentKeys')">
                <NativeSelectOption v-for="key in deploymentKeys" :key="key.id" :value="key.id">{{ key.name ?? i18n.t('workspaceAiDefaultKey') }}</NativeSelectOption>
              </NativeSelectOptGroup>
              <NativeSelectOptGroup v-if="savedKeys.length" :label="i18n.t('workspaceAiSavedKeys')">
                <NativeSelectOption v-for="key in savedKeys" :key="key.id" :value="key.id">{{ key.name ?? i18n.t('workspaceAiPreviousKey') }}</NativeSelectOption>
              </NativeSelectOptGroup>
              <NativeSelectOption v-if="canEdit" value="new">{{ i18n.t('workspaceAiAddKey') }}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <template v-if="addingKey && canEdit">
            <Field>
              <FieldLabel :for="prefix + '-key-name'">{{ i18n.t('workspaceAiKeyName') }}</FieldLabel>
              <Input :id="prefix + '-key-name'" :model-value="keyName" type="text" required maxlength="80"
                @update:model-value="keyName = String($event).trim()" />
            </Field>
            <Field>
              <FieldLabel :for="prefix + '-key'">{{ i18n.t('workspaceAiNewKeyValue') }}</FieldLabel>
              <InputGroup>
                <InputGroupInput :id="prefix + '-key'" :model-value="apiKey" :type="showKey ? 'text' : 'password'" required
                  autocomplete="new-password" spellcheck="false" autocapitalize="off" maxlength="2048"
                  @update:model-value="apiKey = String($event).trim()" />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" :aria-label="i18n.t(showKey ? 'workspaceAiHideKey' : 'workspaceAiShowKey')"
                    :aria-pressed="showKey" :disabled="!apiKey" @click="showKey = !showKey">
                    <EyeOff v-if="showKey" aria-hidden="true" />
                    <Eye v-else aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </template>
        </template>
      </template>
    </FieldGroup>
  </FieldSet>
</template>
