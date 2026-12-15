<script setup lang="ts">
import PageHeader from '@/ui/PageHeader.vue'
import BackLink from '@/ui/BackLink.vue'
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, nextTick, ref, toRefs, watch } from 'vue'
import { toast } from 'vue-sonner'
import { useDraft } from '@/app/useDraft'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import type { TextKey } from '@/i18n/messages'
import {
  aiFieldLimits, canBrowseGroups, hostedAiProfileDefaults, hostedAiProviderIds, hostedAiProviders, newId,
  type HostedAiProfile, type HostedAiProfileInput, type HostedAiSettingsView,
} from '@testready/shared'
import { aiApi } from './api'
import { managerLinks } from '@/app/navigation'
import { useRequestTask } from '@/app/useRequestTask'
import AiAddKeyDialog from './AiAddKeyDialog.vue'
import { useI18nStore } from '@/i18n/store'
import AiProviderFields from './AiProviderFields.vue'
import AiModelFields from './AiModelFields.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSeparator, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'

const account = useSignedInAccount()
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const { snapshot, canEdit } = toRefs(props)
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const { busy, message, failure, run } = useRequestTask()
/** The outcome of the last model list or connection test, shown beside the editor. */
const notice = ref<TextKey | null>(null)
watch(busy, started => { if (started) notice.value = null })
const canViewGroups = computed(() => canBrowseGroups(account.value))
const canAssignGroups = computed(() => canEdit.value && canViewGroups.value && snapshot.value.groups.some(group => group.canAssign))
const profileSelection = computed(() => typeof route.params.profileId === 'string' ? route.params.profileId : '')
const currentProfile = computed(() => snapshot.value.profiles.find(profile => profile.id === profileSelection.value))
const isNew = computed(() => profileSelection.value === 'new' && canEdit.value)
/** The id the profile is saved under: its own, or a new one for a new profile. */
const profileId = ref('')
const initialForm = ref<HostedAiProfileInput>()
const { draft: form, dirty } = useDraft(initialForm)
/** After a save or test attempt: the fields left empty are marked and explained. */
const submitted = ref(false)
const editorStart = ref<HTMLElement | null>(null)
const models = ref<string[]>([])
const hasKey = computed(() => snapshot.value.credentials.some(key => key.id === form.value?.credentialId))
/** Whether the profile names itself, a model and a key, as a save and a connection test need. */
const complete = computed(() => !!form.value?.name && !!form.value.model.trim() && hasKey.value)
const conflicted = computed(() => failure.value?.status === 409)
const canReload = computed(() => conflicted.value || (failure.value && failure.value.status >= 500))
/** A profile in use, as the site default or by a group, cannot be deleted. */
const inUse = computed(() => !!currentProfile.value && (currentProfile.value.id === snapshot.value.defaultProfileId || currentProfile.value.assigned))
const editorMessage = computed(() => message.value ?? (notice.value === 'workspaceAiModelsEmpty' ? null : notice.value))

function profileForm({ id: _id, assigned: _assigned, endpoint: _endpoint, ...settings }: HostedAiProfile, revision: number): HostedAiProfileInput {
  return { ...settings, revision, makeDefault: false }
}

function resetForm() {
  models.value = []
  const settings = snapshot.value
  let draft: HostedAiProfileInput | undefined
  if (currentProfile.value) {
    profileId.value = currentProfile.value.id
    draft = profileForm(currentProfile.value, settings.revision)
  } else if (isNew.value) {
    profileId.value = newId()
    const key = settings.credentials.length === 1 ? settings.credentials[0] : undefined
    const provider = hostedAiProviderIds.find(id => hostedAiProviders[id].baseURL === key?.endpoint) ?? 'openai-compatible'
    draft = {
      provider, credentialId: key?.id ?? '', model: '',
      maxTokens: null, reasoningEffort: null, temperature: null, topP: null, ...hostedAiProfileDefaults,
      name: '', revision: settings.revision, makeDefault: !settings.available && !settings.profiles.length,
    }
  }
  initialForm.value = draft
  form.value = draft && { ...draft }
  submitted.value = false
}

watch(snapshot, () => {
  failure.value = null
  message.value = null
  resetForm()
}, { immediate: true })
watch(profileSelection, async (_selection, previous) => {
  resetForm()
  message.value = null
  failure.value = null
  notice.value = null
  if (previous === 'new' && busy.value && currentProfile.value) return
  await nextTick()
  editorStart.value?.focus()
})
watch(form, () => {
  if (!conflicted.value) message.value = null
  notice.value = null
}, { deep: true, flush: 'sync' })
watch(() => [form.value?.provider, form.value?.credentialId], () => { models.value = [] })

const sameProfile = (to: RouteLocationNormalized, from: RouteLocationNormalized) => to.params.profileId === from.params.profileId

function save() {
  submitted.value = true
  if (!form.value || !canEdit.value || !complete.value || conflicted.value || (!isNew.value && !dirty.value)) return
  const draft = { ...form.value }
  const id = profileId.value
  return run(async signal => {
    const result = await aiApi.saveProfile(id, draft, signal)
    if (signal.aborted) return
    emit('saved', result)
    await nextTick()
    // The new profile already exists on the server. Replace its draft URL with its saved URL.
    if (isNew.value) await router.replace(managerLinks.aiProfile(id))
    if (signal.aborted) return
    const profile = result.profiles.find(item => item.id === id)
    toast.success(i18n.t(result.defaultProfileId === id ? 'workspaceAiProfileSavedDefault'
      : profile?.assigned ? 'workspaceAiProfileSavedGroups' : 'workspaceAiProfileSavedUnassigned'))
  }, 'workspaceAiSaveError')
}

function deleteProfile(done: () => void) {
  if (!currentProfile.value) return
  const { id } = currentProfile.value
  const { revision } = snapshot.value
  return run(async signal => {
    const result = await aiApi.deleteProfile(id, revision, signal)
    if (signal.aborted) return
    done()
    emit('saved', result)
    await router.replace(managerLinks.aiProfile())
    toast.success(i18n.t('workspaceAiProfileDeleted'))
  }, 'workspaceAiSaveError')
}

function fetchModels() {
  if (!form.value || !canEdit.value || !hasKey.value || conflicted.value) return
  const { provider, credentialId, revision } = form.value
  return run(async signal => {
    const result = await aiApi.models({ provider, credentialId, revision }, signal)
    if (signal.aborted) return
    models.value = result.models
    notice.value = result.models.length ? 'workspaceAiModelsReady' : 'workspaceAiModelsEmpty'
  }, 'workspaceAiProviderError')
}

function testConnection() {
  submitted.value = true
  if (!form.value || !canEdit.value || !complete.value || conflicted.value) return
  const { name: _name, makeDefault: _default, ...settings } = form.value
  return run(async signal => {
    await aiApi.test(settings, signal)
    if (!signal.aborted) notice.value = 'workspaceAiTestOk'
  }, 'workspaceAiProviderError')
}
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <DiscardChangesGuard :dirty="dirty" :same-view="sameProfile" />
    <div ref="editorStart" tabindex="-1" class="grid min-w-0 gap-3 outline-none">
      <BackLink :to="managerLinks.aiProfile()" :label="i18n.t('workspaceAiBackToProfiles')" />
      <PageHeader :title="isNew ? i18n.t('workspaceAiNewProfile') : currentProfile?.name ?? i18n.t('workspaceAiProfiles')" class="wrap-anywhere">
        <Button v-if="currentProfile && canAssignGroups" variant="outline" as-child>
          <RouterLink :to="managerLinks.aiGroup('', currentProfile.id)">{{ i18n.t('workspaceAiAssignGroups') }}</RouterLink>
        </Button>
      </PageHeader>
    </div>

    <WorkspaceNotice v-if="!isNew && !currentProfile" :text="i18n.t('workspaceAiProfileMissing')" />
    <div v-else-if="isNew && !snapshot.credentials.length" class="space-y-4">
      <p class="text-sm text-muted-foreground">{{ i18n.t('aiFirstKey') }}</p>
      <AiAddKeyDialog :snapshot="snapshot" @saved="emit('saved', $event)" @reload="emit('reload')" />
    </div>
    <form v-else-if="form" class="@container grid min-w-0 gap-5" :aria-busy="busy" novalidate @submit.prevent="save">
      <p v-if="!canEdit" class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiReadOnly') }}</p>
      <fieldset :disabled="busy || !canEdit" class="grid min-w-0 gap-5">
        <FieldGroup class="grid items-center gap-4 @xl:grid-cols-2">
          <Field :data-invalid="(submitted && !form.name) || undefined">
            <FieldLabel for="ai-profile-name">{{ i18n.t('workspaceAiProfileName') }}</FieldLabel>
            <Input id="ai-profile-name" :model-value="form.name" name="profile-name" type="text" :maxlength="aiFieldLimits.nameChars"
              :aria-invalid="submitted && !form.name" @update:model-value="form.name = String($event).trim()" />
            <FieldError v-if="submitted && !form.name">{{ i18n.t('contentFieldRequired') }}</FieldError>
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
        <FieldSet class="min-w-0 gap-2">
          <FieldLegend>{{ i18n.t('workspaceAiConnection') }}</FieldLegend>
          <FieldGroup class="grid gap-4 @xl:grid-cols-2">
            <AiProviderFields v-model="form" use="text" :snapshot="snapshot" :show-errors="submitted" />
          </FieldGroup>
        </FieldSet>
        <AiModelFields v-model="form" :models="models" :can-discover="canEdit" :show-errors="submitted"
          :discovery-empty="notice === 'workspaceAiModelsEmpty'"
          :discover-disabled="!hasKey || conflicted" @discover="fetchModels" />
      </fieldset>
      <WorkspaceNotice v-if="canEdit && editorMessage"
        :tone="message ? 'error' : 'info'" :text="i18n.t(editorMessage)">
        <Button v-if="canReload" variant="outline" size="sm" type="button"
          :disabled="busy" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
      </WorkspaceNotice>
      <div v-if="canEdit" class="flex flex-wrap items-center gap-2 border-t pt-5">
        <Button type="submit" :disabled="busy || conflicted || (!isNew && !dirty)">
          {{ i18n.t('workspaceAiSaveProfile') }}
        </Button>
        <Button v-if="!isNew && dirty" variant="ghost" type="button" :disabled="busy" @click="resetForm">{{ i18n.t('commonDiscardChanges') }}</Button>
        <Button variant="outline" type="button" :disabled="busy || conflicted" @click="testConnection">
          {{ i18n.t('workspaceAiTest') }}
        </Button>
        <ConfirmAction v-if="currentProfile && !inUse" :title="i18n.t('workspaceAiDeleteProfile')" :target="currentProfile.name"
          :description="i18n.t('workspaceAiDeleteProfileEffect')" :confirm-label="i18n.t('workspaceAiDeleteProfile')" destructive
          :busy="busy" :error="message && i18n.t(message)" @confirm="deleteProfile">
          <Button variant="ghost" type="button" class="text-destructive" :disabled="busy || dirty">{{ i18n.t('workspaceAiDeleteProfile') }}</Button>
        </ConfirmAction>
        <span v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiWorking') }}</span>
        <span v-else class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiSaveVerifies') }}</span>
        <p v-if="currentProfile && inUse" class="basis-full text-sm text-muted-foreground">{{ i18n.t('workspaceAiProfileInUse') }}</p>
        <p v-if="currentProfile && !canViewGroups" class="basis-full text-sm text-muted-foreground">{{ i18n.t('workspaceAiGroupsAccessHint') }}</p>
      </div>
    </form>
  </section>
</template>
