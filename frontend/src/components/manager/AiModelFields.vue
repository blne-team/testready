<script setup lang="ts">
import { ChevronDownIcon } from '@heroicons/vue/24/outline'
import { computed, useId } from 'vue'
import { hostedAiMaxTokens, hostedAiReasoningEfforts, workersAiReasoningEfforts, type HostedAiProfileInput } from '@exameow/shared'
import { useI18nStore } from '@/stores/i18n'

defineProps<{ models: string[]; canDiscover: boolean; discoverDisabled: boolean; discoveryEmpty: boolean }>()
const emit = defineEmits<{ discover: [] }>()
const draft = defineModel<HostedAiProfileInput>({ required: true })
const i18n = useI18nStore()
const titleId = useId()
const external = computed(() => draft.value.provider === 'openai-compatible')
const reasoningEfforts = computed(() => external.value ? hostedAiReasoningEfforts : workersAiReasoningEfforts)

function optionalNumber(event: Event) {
  const input = event.target as HTMLInputElement
  return input.value === '' ? null : input.valueAsNumber
}

function chooseModel(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  if (id) draft.value.model = id
}
</script>

<template>
  <section class="ai-editor-section" :aria-labelledby="titleId">
    <h2 :id="titleId" class="workspace-panel-title">{{ i18n.t('workspaceAiModelSettings') }}</h2>
    <label class="workspace-field">
      {{ i18n.t('configSectionModel') }}
      <input v-model.trim="draft.model" class="input-outlined" :placeholder="i18n.t('configEnterModel')"
        autocomplete="off" autocapitalize="off" spellcheck="false" required maxlength="200" />
    </label>
    <div v-if="canDiscover" class="ai-editor-fields">
      <button class="btn-outlined ai-start" type="button" :disabled="discoverDisabled" @click="emit('discover')">
        {{ i18n.t('configFetchModels') }}
      </button>
      <div v-if="models.length" class="workspace-field">
        <label :for="titleId + '-discovered'">{{ i18n.t('workspaceAiDiscoveredModels') }}</label>
        <select :id="titleId + '-discovered'" class="input-outlined" :value="models.includes(draft.model) ? draft.model : ''" @change="chooseModel">
          <option value="" disabled>{{ i18n.t('workspaceAiChooseModel') }}</option>
          <option v-for="model in models" :key="model" :value="model">{{ model }}</option>
        </select>
      </div>
      <p v-if="discoveryEmpty" class="workspace-hint" role="status">{{ i18n.t('workspaceAiModelsEmpty') }}</p>
    </div>
    <details class="ai-advanced">
      <summary>{{ i18n.t('configAdvancedAI') }} <ChevronDownIcon class="size-4" aria-hidden="true" /></summary>
      <div class="ai-advanced-fields">
        <label class="workspace-field">
          {{ i18n.t('configReasoningEffort') }}
          <select v-model="draft.reasoningEffort" class="input-outlined">
            <option :value="null">{{ i18n.t('configReasoningDefault') }}</option>
            <option v-for="level in reasoningEfforts" :key="level" :value="level">{{ level }}</option>
          </select>
        </label>
        <label class="workspace-field">
          {{ i18n.t('configMaxTokens') }}
          <input :value="draft.maxTokens ?? ''" class="input-outlined" type="number" min="1" :max="hostedAiMaxTokens"
            :placeholder="i18n.t('workspaceAiAutomatic')" @input="draft.maxTokens = optionalNumber($event)" />
        </label>
        <label class="workspace-field">
          {{ i18n.t('configTemperature') }}
          <input :value="draft.temperature ?? ''" class="input-outlined" type="number" min="0" max="2" step="any"
            :placeholder="i18n.t('configReasoningDefault')" @input="draft.temperature = optionalNumber($event)" />
        </label>
        <label class="workspace-field">
          {{ i18n.t('workspaceAiTopP') }}
          <input :value="draft.topP ?? ''" class="input-outlined" type="number" min="0.001" max="1" step="any"
            :placeholder="i18n.t('configReasoningDefault')" @input="draft.topP = optionalNumber($event)" />
        </label>
        <template v-if="external">
          <label class="workspace-field">
            {{ i18n.t('configTokenParameter') }}
            <select v-model="draft.tokenParameter" class="input-outlined">
              <option value="max_tokens">max_tokens</option>
              <option value="max_completion_tokens">max_completion_tokens</option>
            </select>
          </label>
          <label class="workspace-field">
            {{ i18n.t('configTimeout') }}
            <input v-model.number="draft.timeoutSeconds" class="input-outlined" type="number" min="5" max="60" required />
          </label>
          <label class="workspace-field">
            {{ i18n.t('configRetries') }}
            <input v-model.number="draft.retries" class="input-outlined" type="number" min="0" max="2" required />
          </label>
        </template>
        <p class="workspace-hint ai-field-wide">{{ i18n.t('workspaceAiModelOptions') }}</p>
      </div>
    </details>
  </section>
</template>
