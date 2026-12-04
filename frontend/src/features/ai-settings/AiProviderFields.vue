<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import {
  aiEndpointLabel, allowsAiEndpoint, hostedAiProviderIds, hostedAiProviders, normalizeAiEndpoint, suggestedAiEndpoints,
  type HostedAiSettings, type HostedAiSettingsView,
} from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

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
  <section class="ai-editor-section" :aria-labelledby="prefix + '-title'">
    <h2 :id="prefix + '-title'" class="workspace-panel-title">{{ i18n.t('workspaceAiConnection') }}</h2>
    <div class="workspace-field">
      <label :for="prefix + '-provider'">{{ i18n.t('workspaceAiProvider') }}</label>
      <select :id="prefix + '-provider'" class="input-outlined" :value="draft.provider"
        @change="emit('provider', ($event.target as HTMLSelectElement).value as HostedAiSettings['provider'])">
        <option v-for="provider in hostedAiProviderIds" :key="provider" :value="provider">
          {{ provider === 'openai-compatible' ? i18n.t('workspaceAiOpenAiCompatible') : hostedAiProviders[provider].name }}
        </option>
      </select>
    </div>
    <p v-if="draft.provider === 'workers-ai' && !snapshot.workersAiAvailable" class="workspace-hint">{{ i18n.t('workspaceAiWorkersSetup') }}</p>

    <div v-if="draft.provider !== 'workers-ai'" class="ai-editor-fields">
      <p v-if="!policy.any && !policy.endpoints.length" class="workspace-hint">{{ i18n.t('workspaceAiEndpointSetup') }}</p>
      <div v-if="policy.any" class="workspace-field">
        <label :for="prefix + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</label>
        <input :id="prefix + '-endpoint'" v-model.trim="endpointText" class="input-outlined" type="url" inputmode="url" required
          :list="prefix + '-endpoints'" placeholder="https://" :aria-invalid="endpointInvalid" :aria-describedby="prefix + '-endpoint-hint'"
          @change="enterEndpoint" @keydown.enter.prevent="enterEndpoint" />
        <datalist :id="prefix + '-endpoints'">
          <option v-for="endpoint in suggestions" :key="endpoint" :value="endpoint">{{ endpointLabel(endpoint) }}</option>
        </datalist>
        <span :id="prefix + '-endpoint-hint'" class="workspace-hint font-normal" :role="endpointInvalid ? 'alert' : undefined">
          {{ i18n.t(endpointInvalid ? 'workspaceAiEndpointInvalid' : 'workspaceAiEndpointHint') }}
        </span>
      </div>
      <div v-else-if="policy.endpoints.length || draft.endpoint" class="workspace-field">
        <label :for="prefix + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</label>
        <select :id="prefix + '-endpoint'" :value="draft.endpoint ?? ''" class="input-outlined" required
          @change="emit('endpoint', ($event.target as HTMLSelectElement).value)">
          <option value="" disabled>{{ i18n.t('workspaceAiChooseEndpoint') }}</option>
          <option v-if="draft.endpoint && !approved" :value="draft.endpoint" disabled>{{ draft.endpoint }}</option>
          <option v-for="endpoint in policy.endpoints" :key="endpoint" :value="endpoint">{{ endpointLabel(endpoint) }}</option>
        </select>
        <span v-if="draft.endpoint && endpointLabel(draft.endpoint) !== draft.endpoint" class="workspace-hint font-normal">{{ draft.endpoint }}</span>
        <span v-if="draft.endpoint && !approved" class="workspace-hint font-normal">{{ i18n.t('workspaceAiEndpointUnavailable') }}</span>
      </div>

      <div v-if="approved" class="ai-editor-fields">
        <div class="workspace-field">
          <label :for="prefix + '-credential'">{{ i18n.t('workspaceAiKeyLabel') }}</label>
          <select :id="prefix + '-credential'" :value="addingKey ? 'new' : (draft.credentialId ?? '')" class="input-outlined" required
            @change="emit('credential', ($event.target as HTMLSelectElement).value)">
            <option value="" disabled>{{ i18n.t('workspaceAiChooseKey') }}</option>
            <option v-if="draft.credentialId && !selectedKey" :value="draft.credentialId" disabled>{{ i18n.t('workspaceAiKeyUnavailable') }}</option>
            <optgroup v-if="deploymentKeys.length" :label="i18n.t('workspaceAiDeploymentKeys')">
              <option v-for="key in deploymentKeys" :key="key.id" :value="key.id">{{ key.name ?? i18n.t('workspaceAiDefaultKey') }}</option>
            </optgroup>
            <optgroup v-if="savedKeys.length" :label="i18n.t('workspaceAiSavedKeys')">
              <option v-for="key in savedKeys" :key="key.id" :value="key.id">{{ key.name ?? i18n.t('workspaceAiPreviousKey') }}</option>
            </optgroup>
            <option v-if="canEdit" value="new">{{ i18n.t('workspaceAiAddKey') }}</option>
          </select>
        </div>
        <div v-if="addingKey && canEdit" class="ai-editor-fields ai-key-fields">
          <label class="workspace-field">
            {{ i18n.t('workspaceAiKeyName') }}
            <input v-model.trim="keyName" class="input-outlined" type="text" required maxlength="80" />
          </label>
          <div class="workspace-field">
            <label :for="prefix + '-key'">{{ i18n.t('workspaceAiNewKeyValue') }}</label>
            <div class="ai-key">
              <input :id="prefix + '-key'" v-model.trim="apiKey" class="input-outlined" :type="showKey ? 'text' : 'password'"
                required autocomplete="new-password" spellcheck="false" autocapitalize="off" maxlength="2048" />
              <button :aria-label="i18n.t(showKey ? 'workspaceAiHideKey' : 'workspaceAiShowKey')"
                :aria-pressed="showKey" :disabled="!apiKey" class="btn-icon" type="button" @click="showKey = !showKey">
                <EyeSlashIcon v-if="showKey" class="size-5" aria-hidden="true" />
                <EyeIcon v-else class="size-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
