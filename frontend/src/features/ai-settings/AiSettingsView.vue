<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import type { ComponentPublicInstance } from 'vue'
import { ArrowLeft } from '@lucide/vue'
import { allowsAiEndpoint, canBrowseGroups, canWriteHostedAiConfig, defaultAiEndpoint, hostedAiProviderIds, hostedAiProviders, newId, type HostedAccount, type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettings, type HostedAiSettingsView } from '@testready/shared'
import { aiApi } from './api'
import { aiAssignmentsRoute, aiSettingsRoute } from '@/app/navigation'
import { useAiSettings } from './useAiSettings'
import { useI18nStore } from '@/i18n/store'
import AiDailyAllowance from './AiDailyAllowance.vue'
import AiProfileList from './AiProfileList.vue'
import AiProviderFields from './AiProviderFields.vue'
import AiModelFields from './AiModelFields.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from '@/ui/components/field'
import { Input } from '@/ui/components/input'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const { snapshot, busy, message, load, run } = useAiSettings(() => emit('denied'))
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
const rotationInput = ref<ComponentPublicInstance | null>(null)
const rotationButton = ref<ComponentPublicInstance | null>(null)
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

/**
 * The first provider, in catalogue order, this deployment can reach: Workers AI when it is bound, a named provider when
 * its API root is approved, and an OpenAI-compatible endpoint when any endpoint may be used or one is listed.
 */
function firstAvailableProvider(settings: HostedAiSettingsView): HostedAiSettings['provider'] {
  const { endpointPolicy: policy } = settings
  return hostedAiProviderIds.find(provider => {
    if (provider === 'workers-ai') return settings.workersAiAvailable
    const base = hostedAiProviders[provider].baseURL
    return base ? allowsAiEndpoint(policy, base) : policy.any || policy.endpoints.length > 0
  }) ?? 'workers-ai'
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
    const provider = firstAvailableProvider(settings)
    draft = {
      ...connectionDefaults(provider, provider === 'workers-ai' ? null : defaultAiEndpoint(provider, settings.endpointPolicy)),
      name: '', profileId: newId(), revision: settings.revision,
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


const sameProfile = (to: RouteLocationNormalized, from: RouteLocationNormalized) => to.query.profile === from.query.profile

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
  ;(rotationInput.value?.$el as HTMLInputElement | undefined)?.focus()
}

async function cancelRotation() {
  rotating.value = false
  rotationKey.value = ''
  if (!conflicted.value) message.value = null
  await nextTick()
  const trigger = rotationButton.value?.$el as HTMLButtonElement | undefined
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
    ;(rotationButton.value?.$el as HTMLButtonElement | undefined)?.focus()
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

</script>

<template>
  <section class="grid min-w-0 gap-6">
    <DiscardChangesGuard :dirty="dirty || !!rotationKey" :same-view="sameProfile" />
    <div ref="editorStart" tabindex="-1" class="grid gap-3 outline-none">
      <Button v-if="profileSelection" variant="ghost" size="sm" as-child class="-ms-2 justify-self-start">
        <RouterLink :to="aiSettingsRoute">
          <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('workspaceAiBackToProfiles') }}
        </RouterLink>
      </Button>
      <PageHeader
        :title="isNew ? i18n.t('workspaceAiNewProfile') : currentProfile?.name ?? i18n.t('managerAiModels')"
        :description="profileSelection ? undefined : i18n.t('workspaceAiConfigIntro')"
      >
        <Button v-if="currentProfile && canAssignGroups" variant="outline" as-child>
          <RouterLink :to="{ ...aiAssignmentsRoute, query: { profile: currentProfile.id } }">{{ i18n.t('workspaceAiAssignGroups') }}</RouterLink>
        </Button>
      </PageHeader>
    </div>

    <p v-if="!snapshot && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiLoading') }}</p>
    <WorkspaceNotice v-if="!snapshot && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>

    <template v-if="snapshot && !profileSelection">
      <AiProfileList :snapshot="snapshot" :can-edit="canEdit" />
      <AiDailyAllowance :snapshot="snapshot" :can-edit="canEdit" @saved="view => { snapshot = view }" @denied="emit('denied')" />
    </template>
    <WorkspaceNotice v-if="snapshot && profileSelection && !isNew && !currentProfile" :text="i18n.t('workspaceAiProfileMissing')" />

    <Card v-if="rotationCredential && rotating">
      <form class="contents" :aria-busy="busy" @submit.prevent="rotateKey">
        <CardHeader>
          <CardTitle>{{ i18n.t('workspaceAiRotateKey') }}</CardTitle>
          <CardDescription>{{ i18n.t('workspaceAiRotateKeyHint', { name: rotationCredential.name ?? i18n.t('workspaceAiPreviousKey') }) }}</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-4">
          <Field>
            <FieldLabel for="ai-rotation-key">{{ i18n.t('workspaceAiNewKeyValue') }}</FieldLabel>
            <Input id="ai-rotation-key" ref="rotationInput" :model-value="rotationKey" type="password" required maxlength="2048"
              autocomplete="new-password" spellcheck="false" autocapitalize="off" :disabled="busy || conflicted"
              @update:model-value="rotationKey = String($event).trim()" />
          </Field>
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
            <Button v-if="conflicted || message === 'workspaceAiSaveError'" variant="outline" size="sm" type="button"
              :disabled="busy" @click="load">{{ i18n.t('workspaceAiReload') }}</Button>
          </WorkspaceNotice>
        </CardContent>
        <CardFooter class="flex flex-wrap items-center gap-2">
          <Button type="submit" :disabled="busy || conflicted || !rotationKey">{{ i18n.t('workspaceAiVerifyAndRotate') }}</Button>
          <Button variant="outline" type="button" :disabled="busy" @click="cancelRotation">{{ i18n.t('practiceCancel') }}</Button>
          <span v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiWorking') }}</span>
        </CardFooter>
      </form>
    </Card>

    <Card v-else-if="snapshot && form && (currentProfile || isNew)">
      <form class="contents" :aria-busy="busy" @submit.prevent="save">
        <CardContent class="grid gap-6">
          <p v-if="!canEdit" class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiReadOnly') }}</p>
          <fieldset :disabled="busy || !canEdit" class="grid min-w-0 gap-6">
            <FieldGroup>
              <Field>
                <FieldLabel for="ai-profile-name">{{ i18n.t('workspaceAiProfileName') }}</FieldLabel>
                <Input id="ai-profile-name" :model-value="form.name" name="profile-name" type="text" required maxlength="80"
                  @update:model-value="form.name = String($event).trim()" />
              </Field>
              <Badge v-if="currentProfile && currentProfile.id === snapshot.defaultProfileId" class="justify-self-start">{{ i18n.t('workspaceAiSiteDefault') }}</Badge>
              <Field v-else-if="canEdit" orientation="horizontal">
                <Checkbox id="ai-make-default" v-model="form.makeDefault" />
                <FieldContent>
                  <FieldLabel for="ai-make-default">{{ i18n.t('workspaceAiMakeDefault') }}</FieldLabel>
                  <FieldDescription>{{ i18n.t('workspaceAiMakeDefaultHint') }}</FieldDescription>
                </FieldContent>
              </Field>
            </FieldGroup>
            <FieldSeparator />
            <div class="grid min-w-0 gap-8 lg:grid-cols-2">
              <AiProviderFields :snapshot="snapshot" :draft="form" :can-edit="canEdit" :adding-key="Boolean(addingKey)"
                v-model:key-name="keyName" v-model:api-key="apiKey"
                @provider="selectProvider" @endpoint="selectConnection(form.provider, $event)" @credential="selectKey" />
              <AiModelFields v-model="form" :models="models" :can-discover="external && canEdit"
                :discovery-empty="message === 'workspaceAiModelsEmpty'"
                :discover-disabled="!canConnect || conflicted" @discover="fetchModels" />
            </div>
          </fieldset>
          <WorkspaceNotice v-if="canEdit && message && message !== 'workspaceAiModelsEmpty'"
            :tone="successMessages.includes(message) ? 'info' : 'error'" :text="i18n.t(message)">
            <Button v-if="conflicted || message === 'workspaceAiSaveError'" variant="outline" size="sm" type="button"
              :disabled="busy" @click="load">{{ i18n.t('workspaceAiReload') }}</Button>
          </WorkspaceNotice>
        </CardContent>
        <CardFooter v-if="canEdit" class="flex flex-wrap items-center gap-2 border-t">
          <Button type="submit" :disabled="busy || conflicted || !canConnect || !form.name || !hasModel || (!isNew && !dirty)">
            {{ i18n.t('workspaceAiSaveProfile') }}
          </Button>
          <Button variant="outline" type="button" :disabled="busy || conflicted || !canConnect || !hasModel" @click="testConnection">
            {{ i18n.t('workspaceAiTest') }}
          </Button>
          <Button v-if="rotationCredential" ref="rotationButton" variant="outline" type="button"
            :disabled="busy || conflicted || dirty" @click="openRotation">{{ i18n.t('workspaceAiRotateKey') }}</Button>
          <span v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiWorking') }}</span>
          <span v-else class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiSaveVerifies') }}</span>
          <p v-if="currentProfile && !canViewGroups" class="basis-full text-sm text-muted-foreground">{{ i18n.t('workspaceAiGroupsAccessHint') }}</p>
        </CardFooter>
      </form>
    </Card>
  </section>
</template>
