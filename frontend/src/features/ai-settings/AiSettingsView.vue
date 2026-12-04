<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { ArrowLongLeftIcon } from '@heroicons/vue/24/outline'
import {
  aiProviderForEndpoint, allowsAiEndpoint, type AiTraceRetention, canBrowseGroups, canWriteHostedAiConfig, defaultAiEndpoint, type HostedAccount,
  type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettings,
} from '@testready/shared'
import { aiApi } from './api'
import { aiAssignmentsRoute, aiSettingsRoute } from '@/app/navigation'
import { useAiSettings } from './useAiSettings'
import { useI18nStore } from '@/i18n/store'
import AiProfileList from './AiProfileList.vue'
import AiTraceRetentionPanel from './AiTraceRetentionPanel.vue'
import AiProviderFields from './AiProviderFields.vue'
import AiModelFields from './AiModelFields.vue'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const { snapshot, busy, message, load, run } = useAiSettings(() => emit('denied'))

function retentionSaved(traceRetention: AiTraceRetention) {
  if (snapshot.value) snapshot.value = { ...snapshot.value, traceRetention }
}
const canEdit = computed(() => canWriteHostedAiConfig(props.account))
const canViewGroups = computed(() => canBrowseGroups(props.account))
const canAssignGroups = computed(() => canEdit.value && canViewGroups.value && snapshot.value?.groups.some(group => group.canAssign))
const profileSelection = computed(() => typeof route.query.profile === 'string' ? route.query.profile : '')
const currentProfile = computed(() => snapshot.value?.profiles.find(profile => profile.id === profileSelection.value))
const isNew = computed(() => profileSelection.value === 'new' && canEdit.value)
const form = ref<HostedAiProfileInput>()
const initialForm = ref<HostedAiProfileInput>()
const editorStart = ref<HTMLElement | null>(null)
const apiKey = ref('')
const keyName = ref('')
const addingNewKey = ref(false)
const rotating = ref(false)
const rotationKey = ref('')
const rotationInput = ref<HTMLInputElement | null>(null)
const rotationButton = ref<HTMLButtonElement | null>(null)
const models = ref<string[]>([])
const drafts = new Map<string, HostedAiSettings>()
const external = computed(() => !!form.value && form.value.provider !== 'workers-ai')
const endpointApproved = computed(() => !!snapshot.value && !!form.value?.endpoint && allowsAiEndpoint(snapshot.value.endpointPolicy, form.value.endpoint))
const keys = computed(() => snapshot.value?.credentials.filter(key => key.endpoint === form.value?.endpoint) ?? [])
const rotationCredential = computed(() => canEdit.value && !!currentProfile.value && currentProfile.value.provider !== 'workers-ai'
  ? snapshot.value?.credentials.find(key => key.source === 'stored' && key.id === currentProfile.value?.credentialId)
  : undefined)
const addingKey = computed(() => canEdit.value && endpointApproved.value && (
  addingNewKey.value || (!keys.value.length && !form.value?.credentialId)
))
const canConnect = computed(() => external.value
  ? endpointApproved.value && (addingKey.value ? !!keyName.value && !!apiKey.value : keys.value.some(key => key.id === form.value?.credentialId))
  : !!snapshot.value?.workersAiAvailable)
const hasModel = computed(() => !!form.value?.model.trim())
const dirty = computed(() => !!form.value && (!!apiKey.value || !!keyName.value || Object.entries(form.value)
  .some(([field, value]) => value !== initialForm.value?.[field as keyof HostedAiProfileInput])))
const conflicted = computed(() => message.value === 'managerConflict')
const successMessages = [
  'workspaceAiProfileSavedDefault', 'workspaceAiProfileSavedGroups', 'workspaceAiProfileSavedUnassigned',
  'workspaceAiTestOk', 'workspaceAiModelsReady', 'workspaceAiKeyRotated',
]

function profileForm(profile: HostedAiProfile, revision: number): HostedAiProfileInput {
  const { id, assigned: _assigned, ...settings } = profile
  return { ...settings, profileId: id, revision, makeDefault: false }
}

function preferredEndpoint() {
  const settings = snapshot.value
  return settings?.credentials[0]?.endpoint ?? settings?.endpointPolicy.endpoints[0] ?? null
}

function connectionDefaults(provider: HostedAiSettings['provider'], endpoint: string | null): HostedAiSettings {
  const matching = snapshot.value?.credentials.filter(credential => credential.endpoint === endpoint) ?? []
  return {
    provider, endpoint, credentialId: matching.length === 1 ? matching[0]!.id : null,
    model: provider === 'workers-ai' ? snapshot.value?.workersAiModel ?? '' : '',
    maxTokens: null, reasoningEffort: null, temperature: null, topP: null, timeoutSeconds: 30, retries: 0,
  }
}

function clearKeyEntry() {
  addingNewKey.value = false
  keyName.value = ''
  apiKey.value = ''
  models.value = []
}

function resetForm() {
  drafts.clear()
  clearKeyEntry()
  rotating.value = false
  rotationKey.value = ''
  const settings = snapshot.value
  let draft: HostedAiProfileInput | undefined
  if (settings && currentProfile.value) {
    draft = profileForm(currentProfile.value, settings.revision)
  } else if (settings && isNew.value) {
    const endpoint = settings.workersAiAvailable ? null : preferredEndpoint()
    draft = {
      ...connectionDefaults(endpoint ? aiProviderForEndpoint(endpoint) : 'workers-ai', endpoint),
      name: '', profileId: crypto.randomUUID(), revision: settings.revision,
      makeDefault: !settings.available && !settings.profiles.length,
    }
  }
  initialForm.value = draft ? { ...draft } : undefined
  form.value = draft
}

watch([snapshot, profileSelection], resetForm, { immediate: true })
watch(profileSelection, async (_selection, previous) => {
  message.value = null
  if (previous === 'new' && busy.value && currentProfile.value) return
  await nextTick()
  editorStart.value?.focus()
})
watch([form, apiKey, keyName], () => {
  if (!conflicted.value) message.value = null
}, { deep: true, flush: 'sync' })
watch(apiKey, () => { models.value = [] }, { flush: 'sync' })

function mayDiscard() {
  return (!dirty.value && !rotationKey.value) || window.confirm(i18n.t('workspaceAiDiscardProfile'))
}

onBeforeRouteLeave(mayDiscard)
onBeforeRouteUpdate(to => to.query.profile === route.query.profile || mayDiscard())

const connectionKey = (provider: HostedAiSettings['provider'], endpoint: string | null) => `${provider}:${endpoint ?? ''}`

function selectConnection(provider: HostedAiSettings['provider'], endpoint: string | null) {
  if (!form.value) return
  const { name, profileId, makeDefault, revision, ...settings } = form.value
  const key = connectionKey(provider, endpoint)
  if (key === connectionKey(settings.provider, settings.endpoint)) return
  drafts.set(connectionKey(settings.provider, settings.endpoint), settings)
  clearKeyEntry()
  form.value = { ...(drafts.get(key) ?? connectionDefaults(provider, endpoint)), name, profileId, makeDefault, revision }
}

function selectProvider(provider: HostedAiSettings['provider']) {
  selectConnection(provider, provider === 'workers-ai' ? null : defaultAiEndpoint(provider, snapshot.value?.endpointPolicy ?? { any: false, endpoints: [] }))
}

function selectKey(id: string) {
  if (!form.value) return
  clearKeyEntry()
  addingNewKey.value = id === 'new'
  form.value.credentialId = id && !addingNewKey.value ? id : null
}

function input(draft: HostedAiProfileInput): HostedAiProfileInput {
  return {
    ...draft,
    ...(external.value && addingKey.value ? { newCredential: { name: keyName.value, apiKey: apiKey.value } } : {}),
  }
}

function save() {
  if (!form.value || !canEdit.value || !canConnect.value || conflicted.value || (!isNew.value && !dirty.value)) return
  const draft = input(form.value)
  return run(async signal => {
    const result = await aiApi(signal).save(draft)
    if (signal.aborted) return
    snapshot.value = result
    await nextTick()
    // The new profile already exists on the server. Replace its draft URL with its saved URL.
    if (isNew.value) await router.replace({ ...aiSettingsRoute, query: { profile: draft.profileId } })
    if (signal.aborted) return
    const profile = result.profiles.find(item => item.id === draft.profileId)
    message.value = result.defaultProfileId === draft.profileId ? 'workspaceAiProfileSavedDefault'
      : profile?.assigned ? 'workspaceAiProfileSavedGroups' : 'workspaceAiProfileSavedUnassigned'
  }, undefined, 'workspaceAiSaveError')
}

async function openRotation() {
  message.value = null
  rotating.value = true
  await nextTick()
  rotationInput.value?.focus()
}

async function cancelRotation() {
  rotating.value = false
  rotationKey.value = ''
  if (!conflicted.value) message.value = null
  await nextTick()
  const trigger = rotationButton.value
  if (trigger && !trigger.disabled) trigger.focus()
  else editorStart.value?.focus()
}

async function rotateKey() {
  if (!snapshot.value || !rotationCredential.value || !rotationKey.value || conflicted.value) return
  const id = rotationCredential.value.id
  const input = { revision: snapshot.value.revision, apiKey: rotationKey.value }
  await run(async signal => {
    const result = await aiApi(signal).rotateCredential(id, input)
    if (signal.aborted) return
    snapshot.value = result
  }, 'workspaceAiKeyRotated', 'workspaceAiSaveError')
  if (message.value === 'workspaceAiKeyRotated') {
    await nextTick()
    rotationButton.value?.focus()
  }
}

function fetchModels() {
  if (!form.value || !canEdit.value || !canConnect.value || !external.value || conflicted.value) return
  const { provider, endpoint, revision, credentialId, newCredential } = input(form.value)
  return run(async signal => {
    const result = await aiApi(signal).models({ provider, endpoint, revision, credentialId, newCredential })
    if (signal.aborted) return
    models.value = result.models
    message.value = result.models.length ? 'workspaceAiModelsReady' : 'workspaceAiModelsEmpty'
  }, undefined, 'workspaceAiProviderError')
}

function testConnection(event: MouseEvent) {
  if (!form.value || !canEdit.value || !canConnect.value || conflicted.value) return
  const editor = (event.currentTarget as HTMLButtonElement).form
  if (!editor) return
  const nameField = editor.elements.namedItem('profile-name') as HTMLInputElement
  // A profile name is required for saving. The provider test only needs the connection and model.
  const nameRequired = nameField.required
  nameField.required = false
  const valid = editor.reportValidity()
  nameField.required = nameRequired
  if (!valid) return
  const draft = input(form.value)
  return run(async signal => {
    await aiApi(signal).test(draft)
  }, 'workspaceAiTestOk', 'workspaceAiProviderError')
}

function revealInvalidField(event: Event) {
  const panel = (event.target as HTMLElement).closest('details')
  if (panel) panel.open = true
}
</script>

<template>
  <section class="hosted-ai-page">
    <div ref="editorStart" tabindex="-1" class="ai-page-start">
      <RouterLink v-if="profileSelection" :to="aiSettingsRoute" class="btn-text ai-back">
        <ArrowLongLeftIcon class="size-4 rtl:rotate-180" aria-hidden="true" />{{ i18n.t('workspaceAiBackToProfiles') }}
      </RouterLink>
      <WorkspaceHeading
        :title="isNew ? i18n.t('workspaceAiNewProfile') : currentProfile?.name ?? i18n.t('mineAIConfig')"
        :description="profileSelection ? undefined : i18n.t('workspaceAiConfigIntro')"
      >
        <RouterLink v-if="currentProfile && canAssignGroups"
          :to="{ ...aiAssignmentsRoute, query: { profile: currentProfile.id } }" class="btn-outlined">
          {{ i18n.t('workspaceAiAssignGroups') }}
        </RouterLink>
      </WorkspaceHeading>
    </div>

    <p v-if="!snapshot && busy" class="workspace-hint" role="status">{{ i18n.t('workspaceAiLoading') }}</p>
    <WorkspaceNotice v-if="!snapshot && message" tone="error" :text="i18n.t(message)">
      <button class="btn-outlined" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>

    <AiProfileList v-if="snapshot && !profileSelection" :snapshot="snapshot" :can-edit="canEdit" />
    <AiTraceRetentionPanel v-if="snapshot && !profileSelection" :retention="snapshot.traceRetention" :can-edit="canEdit"
      @saved="retentionSaved" @denied="emit('denied')" />
    <WorkspaceNotice v-if="snapshot && profileSelection && !isNew && !currentProfile"
      :text="i18n.t('workspaceAiProfileMissing')" />

    <form v-if="rotationCredential && rotating" class="workspace-panel workspace-stack" :aria-busy="busy" @submit.prevent="rotateKey">
      <h2 class="workspace-panel-title">{{ i18n.t('workspaceAiRotateKey') }}</h2>
      <p class="workspace-hint">{{ i18n.t('workspaceAiRotateKeyHint', { name: rotationCredential.name ?? i18n.t('workspaceAiPreviousKey') }) }}</p>
      <label class="workspace-field">
        {{ i18n.t('workspaceAiNewKeyValue') }}
        <input ref="rotationInput" v-model.trim="rotationKey" class="input-outlined" type="password" required maxlength="2048"
          autocomplete="new-password" spellcheck="false" autocapitalize="off" :disabled="busy || conflicted" />
      </label>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <button v-if="conflicted || message === 'workspaceAiSaveError'" class="btn-outlined" type="button"
          :disabled="busy" @click="load">{{ i18n.t('workspaceAiReload') }}</button>
      </WorkspaceNotice>
      <div class="workspace-actions">
        <button class="btn-filled" type="submit" :disabled="busy || conflicted || !rotationKey">{{ i18n.t('workspaceAiVerifyAndRotate') }}</button>
        <button class="btn-outlined" type="button" :disabled="busy" @click="cancelRotation">{{ i18n.t('practiceCancel') }}</button>
        <span v-if="busy" class="workspace-hint" role="status">{{ i18n.t('workspaceAiWorking') }}</span>
      </div>
    </form>

    <form v-else-if="snapshot && form && (currentProfile || isNew)" class="ai-editor" :aria-busy="busy"
      @submit.prevent="save" @invalid.capture="revealInvalidField">
      <p v-if="!canEdit" class="ai-editor-identity workspace-hint">{{ i18n.t('workspaceAiReadOnly') }}</p>

      <fieldset class="ai-editor-identity" :disabled="busy || !canEdit">
        <label class="workspace-field">
          {{ i18n.t('workspaceAiProfileName') }}
          <input v-model.trim="form.name" class="input-outlined" name="profile-name" type="text" required maxlength="80" />
        </label>
        <p v-if="currentProfile && currentProfile.id === snapshot.defaultProfileId" class="ai-status ai-status--default">
          {{ i18n.t('workspaceAiSiteDefault') }}
        </p>
        <div v-else-if="canEdit" class="ai-default-choice">
          <label class="ai-checkbox">
            <input v-model="form.makeDefault" type="checkbox" aria-describedby="ai-default-choice-help" />
            {{ i18n.t('workspaceAiMakeDefault') }}
          </label>
          <p id="ai-default-choice-help" class="workspace-hint">{{ i18n.t('workspaceAiMakeDefaultHint') }}</p>
        </div>
      </fieldset>

      <fieldset class="ai-editor-grid" :disabled="busy || !canEdit">
        <AiProviderFields :snapshot="snapshot" :draft="form" :can-edit="canEdit" :adding-key="Boolean(addingKey)"
          v-model:key-name="keyName" v-model:api-key="apiKey"
          @provider="selectProvider" @endpoint="selectConnection(form.provider, $event)" @credential="selectKey" />
        <AiModelFields v-model="form" :models="models" :can-discover="external && canEdit"
          :discovery-empty="message === 'workspaceAiModelsEmpty'"
          :discover-disabled="!canConnect || conflicted" @discover="fetchModels" />
      </fieldset>

      <div v-if="canEdit" class="ai-editor-footer">
        <WorkspaceNotice v-if="message && message !== 'workspaceAiModelsEmpty'" :tone="successMessages.includes(message) ? 'info' : 'error'" :text="i18n.t(message)">
          <button v-if="conflicted || message === 'workspaceAiSaveError'" class="btn-outlined" type="button"
            :disabled="busy" @click="load">{{ i18n.t('workspaceAiReload') }}</button>
        </WorkspaceNotice>
        <div class="workspace-actions">
          <button class="btn-filled" type="submit" :disabled="busy || conflicted || !canConnect || !form.name || !hasModel || (!isNew && !dirty)">
            {{ i18n.t('workspaceAiSaveProfile') }}
          </button>
          <button class="btn-outlined" type="button" :disabled="busy || conflicted || !canConnect || !hasModel" @click="testConnection">
            {{ i18n.t('workspaceAiTest') }}
          </button>
          <button v-if="rotationCredential" ref="rotationButton" class="btn-outlined" type="button"
            :disabled="busy || conflicted || dirty" @click="openRotation">{{ i18n.t('workspaceAiRotateKey') }}</button>
          <span v-if="busy" class="workspace-hint" role="status">{{ i18n.t('workspaceAiWorking') }}</span>
          <p v-else class="workspace-hint">{{ i18n.t('workspaceAiSaveVerifies') }}</p>
        </div>
        <p v-if="currentProfile && !canViewGroups" class="workspace-hint">{{ i18n.t('workspaceAiGroupsAccessHint') }}</p>
      </div>
    </form>
  </section>
</template>

<style src="@/assets/hosted-ai.css"></style>
