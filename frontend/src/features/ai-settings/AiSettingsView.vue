<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import type { ComponentPublicInstance } from 'vue'
import { ArrowLeft, CircleOff } from '@lucide/vue'
import type { MessageKey } from '@/i18n/messages'
import { allowsAiEndpoint, canBrowseGroups, canWriteHostedAiConfig, defaultAiEndpoint, hostedAiProfileDefaults, hostedAiProviderIds, hostedAiProviders, newId, type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettings, type HostedAiSettingsView } from '@testready/shared'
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
import { Alert, AlertDescription, AlertTitle } from '@/ui/components/alert'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from '@/ui/components/field'
import { Input } from '@/ui/components/input'

const account = useSignedInAccount()
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const { snapshot, busy, message, failure, load, run } = useAiSettings()
/** The outcome of the last save, key rotation, model list or connection test, shown beside the editor. */
const notice = ref<MessageKey | null>(null)
watch(busy, started => { if (started) notice.value = null })
const canEdit = computed(() => canWriteHostedAiConfig(account.value))
const canViewGroups = computed(() => canBrowseGroups(account.value))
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
const endpointApproved = computed(() => !!snapshot.value && !!form.value?.endpoint && allowsAiEndpoint(snapshot.value.endpointPolicy, form.value.endpoint))
const keys = computed(() => snapshot.value?.credentials.filter(key => key.endpoint === form.value?.endpoint) ?? [])
const rotationCredential = computed(() => canEdit.value && !!currentProfile.value
  ? snapshot.value?.credentials.find(key => key.source === 'stored' && key.id === currentProfile.value?.credentialId)
  : undefined)
const addingKey = computed(() => canEdit.value && endpointApproved.value && (
  addingNewKey.value || (!keys.value.length && !form.value?.credentialId)
))
const canConnect = computed(() => endpointApproved.value && (addingKey.value
  ? !!keyName.value && !!apiKey.value : keys.value.some(key => key.id === form.value?.credentialId)))
const hasModel = computed(() => !!form.value?.model.trim())
const dirty = computed(() => !!form.value && (!!apiKey.value || !!keyName.value || Object.entries(form.value)
  .some(([field, value]) => value !== initialForm.value?.[field as keyof HostedAiProfileInput])))
const conflicted = computed(() => failure.value?.status === 409)
const canReload = computed(() => conflicted.value || !failure.value || failure.value.status >= 500)
/** With no site default, AI works only for learners whose groups are assigned a model, or for no one. */
const aiOff = computed<[MessageKey, MessageKey] | null>(() => !snapshot.value || snapshot.value.defaultProfileId ? null
  : snapshot.value.profiles.some(profile => profile.assigned) ? ['workspaceAiOffOutsideGroupsTitle', 'workspaceAiOffOutsideGroups']
    : ['workspaceAiOffTitle', 'workspaceAiOffForEveryone'])
const editorMessage = computed(() => message.value ?? (notice.value === 'workspaceAiModelsEmpty' ? null : notice.value))

function profileForm(profile: HostedAiProfile, revision: number): HostedAiProfileInput {
  const { id, assigned: _assigned, ...settings } = profile
  return { ...settings, profileId: id, revision, makeDefault: false }
}

/**
 * Prefer an approved catalogue endpoint when opening a new profile. With none approved, the form opens on the
 * OpenAI-compatible provider, whose endpoint the manager enters and the deployment must approve.
 */
function firstAvailableProvider(settings: HostedAiSettingsView): HostedAiSettings['provider'] {
  const { endpointPolicy: policy } = settings
  return hostedAiProviderIds.find(provider => {
    const base = hostedAiProviders[provider].baseURL
    return base ? allowsAiEndpoint(policy, base) : policy.any || policy.endpoints.length > 0
  }) ?? 'openai-compatible'
}

function connectionDefaults(provider: HostedAiSettings['provider'], endpoint: string | null): HostedAiSettings {
  const matching = snapshot.value?.credentials.filter(credential => credential.endpoint === endpoint) ?? []
  return {
    provider, endpoint: endpoint ?? '', credentialId: matching.length === 1 ? matching[0]!.id : null,
    model: '',
    maxTokens: null, reasoningEffort: null, temperature: null, topP: null, ...hostedAiProfileDefaults,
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
      ...connectionDefaults(provider, defaultAiEndpoint(provider, settings.endpointPolicy)),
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
  failure.value = null
  notice.value = null
  if (previous === 'new' && busy.value && currentProfile.value) return
  await nextTick()
  editorStart.value?.focus()
})
watch([form, apiKey, keyName], () => {
  if (!conflicted.value) message.value = null
  notice.value = null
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
  if (snapshot.value) selectConnection(provider, defaultAiEndpoint(provider, snapshot.value.endpointPolicy))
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
    ...(addingKey.value ? { newCredential: { name: keyName.value, apiKey: apiKey.value } } : {}),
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
    notice.value = result.defaultProfileId === draft.profileId ? 'workspaceAiProfileSavedDefault'
      : profile?.assigned ? 'workspaceAiProfileSavedGroups' : 'workspaceAiProfileSavedUnassigned'
  }, 'workspaceAiSaveError')
}

async function openRotation() {
  message.value = null
  notice.value = null
  rotating.value = true
  await nextTick()
  ;(rotationInput.value?.$el as HTMLInputElement | undefined)?.focus()
}

async function cancelRotation() {
  rotating.value = false
  rotationKey.value = ''
  if (!conflicted.value) message.value = null
  notice.value = null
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
    notice.value = 'workspaceAiKeyRotated'
  }, 'workspaceAiSaveError')
  if (notice.value) {
    await nextTick()
    ;(rotationButton.value?.$el as HTMLButtonElement | undefined)?.focus()
  }
}

function fetchModels() {
  if (!form.value || !canEdit.value || !canConnect.value || conflicted.value) return
  const { provider, endpoint, revision, credentialId, newCredential } = input(form.value)
  return run(async signal => {
    const result = await aiApi(signal).models({ provider, endpoint, revision, credentialId, newCredential })
    if (signal.aborted) return
    models.value = result.models
    notice.value = result.models.length ? 'workspaceAiModelsReady' : 'workspaceAiModelsEmpty'
  }, 'workspaceAiProviderError')
}

function testConnection(event: MouseEvent) {
  if (!form.value || !canEdit.value || !canConnect.value || conflicted.value) return
  const editor = (event.currentTarget as HTMLButtonElement).form
  // The provider test reads the whole profile, the same body a save sends.
  if (!editor?.reportValidity()) return
  const draft = input(form.value)
  return run(async signal => {
    await aiApi(signal).test(draft)
    if (!signal.aborted) notice.value = 'workspaceAiTestOk'
  }, 'workspaceAiProviderError')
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
      <Alert v-if="aiOff" role="status">
        <CircleOff aria-hidden="true" />
        <AlertTitle>{{ i18n.t(aiOff[0]) }}</AlertTitle>
        <AlertDescription>{{ i18n.t(aiOff[1]) }}</AlertDescription>
      </Alert>
      <AiProfileList :snapshot="snapshot" :can-edit="canEdit" />
      <AiDailyAllowance :snapshot="snapshot" :can-edit="canEdit" @saved="view => { snapshot = view }" />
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
            <Button v-if="canReload" variant="outline" size="sm" type="button"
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
              <AiModelFields v-model="form" :models="models" :can-discover="canEdit"
                :discovery-empty="notice === 'workspaceAiModelsEmpty'"
                :discover-disabled="!canConnect || conflicted" @discover="fetchModels" />
            </div>
          </fieldset>
          <WorkspaceNotice v-if="canEdit && editorMessage"
            :tone="message ? 'error' : 'info'" :text="i18n.t(editorMessage)">
            <Button v-if="canReload" variant="outline" size="sm" type="button"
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
