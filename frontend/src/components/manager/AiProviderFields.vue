<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import { hostedAiEndpointPresets, type HostedAiSettings, type HostedAiSettingsView } from '@exameow/shared'
import { useI18nStore } from '@/stores/i18n'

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
const approved = computed(() => !!props.draft.endpoint && props.snapshot.endpoints.includes(props.draft.endpoint))
const selectedKey = computed(() => keys.value.some(key => key.id === props.draft.credentialId))

function endpointLabel(endpoint: string) {
  return hostedAiEndpointPresets[endpoint as keyof typeof hostedAiEndpointPresets]?.name ?? endpoint
}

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
        <option value="workers-ai">Cloudflare Workers AI</option>
        <option value="openai-compatible">{{ i18n.t('workspaceAiOpenAiCompatible') }}</option>
      </select>
    </div>
    <p v-if="draft.provider === 'workers-ai' && !snapshot.workersAiAvailable" class="workspace-hint">{{ i18n.t('workspaceAiWorkersSetup') }}</p>

    <div v-if="draft.provider === 'openai-compatible'" class="ai-editor-fields">
      <p v-if="!snapshot.endpoints.length" class="workspace-hint">{{ i18n.t('workspaceAiEndpointSetup') }}</p>
      <div v-if="snapshot.endpoints.length || draft.endpoint" class="workspace-field">
        <label :for="prefix + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</label>
        <select :id="prefix + '-endpoint'" :value="draft.endpoint ?? ''" class="input-outlined" required
          @change="emit('endpoint', ($event.target as HTMLSelectElement).value)">
          <option value="" disabled>{{ i18n.t('workspaceAiChooseEndpoint') }}</option>
          <option v-if="draft.endpoint && !approved" :value="draft.endpoint" disabled>{{ draft.endpoint }}</option>
          <option v-for="endpoint in snapshot.endpoints" :key="endpoint" :value="endpoint">{{ endpointLabel(endpoint) }}</option>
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
