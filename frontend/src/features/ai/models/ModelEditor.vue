<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { aiFieldLimits, type AiConfiguration, type AiProfile, type AiProfileInput } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useOrganization } from '@/app/access/organization'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import SwitchField from '@/ui/controls/SwitchField.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { aiApi } from '../api'
import KeyChoice from '../keys/KeyChoice.vue'
import ModelChoice from './ModelChoice.vue'
import ModelOptions, { optionsValid } from './ModelOptions.vue'
import { useAiChange, useAiPart } from '../useAi'

/** One connected model: what it is called and runs on, whether it is everyone's, and how it is asked. Saving tries it first. */
const props = defineProps<{ ai: AiConfiguration; model: AiProfile }>()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const locked = !useOrganization().may('ai.config.write')
const change = useAiChange()
const isDefault = computed(() => props.ai.defaultProfileId === props.model.id)

const settingsOf = (ai: AiConfiguration): Omit<AiProfileInput, 'revision'> | null => {
  const found = ai.profiles.find(entry => entry.id === props.model.id)
  if (!found) return null
  const { id: own, endpoint: _endpoint, groups: _groups, ...settings } = found
  return { ...settings, makeDefault: ai.defaultProfileId === own }
}
const part = useAiPart(() => props.ai, settingsOf, (value, revision, signal) => aiApi.saveModel(props.model.id, { ...value, name: value.name.trim(), model: value.model.trim(), revision }, signal))
const { draft, dirty, busy } = part
const valid = computed(() => !!draft.value.name.trim() && !!draft.value.model.trim() && !!draft.value.credentialId && optionsValid(draft.value))

const models = shallowRef<string[]>([])
const listing = useSave((_: null, signal) => aiApi.models({ provider: draft.value.provider, credentialId: draft.value.credentialId, revision: props.ai.revision }, signal), {
  onSaved(found) { models.value = found }, fallback: 'workspaceAiProviderError',
})
const testing = useSave((_: null, signal) => {
  const { name: _name, makeDefault: _default, ...settings } = draft.value
  return aiApi.test({ ...settings, revision: props.ai.revision }, signal)
}, { onSaved: () => toast.success(i18n.t('workspaceAiTestOk')), fallback: 'workspaceAiProviderError' })
const removing = useSave((_: () => void, signal) => change((revision, abort) => aiApi.deleteModel(props.model.id, revision, abort), signal, settingsOf), {
  async onSaved(_answer, close) {
    close()
    await router.replace({ name: 'ai', params: { section: 'models', item: '' } })
    toast.success(i18n.t('workspaceAiProfileDeleted'))
  },
})
</script>

<template>
  <DraftForm v-slot="{ submitted }" :part="part" :valid="valid" :locked="locked">
    <h3 class="text-lg font-semibold wrap-anywhere"><bdi>{{ model.name }}</bdi></h3>
    <FieldGroup>
      <SwitchField v-model="draft.makeDefault" :label="i18n.t('workspaceAiMakeDefault')" :hint="i18n.t(isDefault ? 'aiDefaultFixed' : 'workspaceAiMakeDefaultHint')" :disabled="busy || locked || isDefault" />
      <Field :data-invalid="(submitted && !draft.name.trim()) || undefined">
        <FieldLabel :for="`${id}-name`">{{ i18n.t('workspaceAiProfileName') }}</FieldLabel>
        <Input :id="`${id}-name`" v-model="draft.name" dir="auto" autocomplete="off" :maxlength="aiFieldLimits.nameChars" :disabled="busy || locked" :aria-invalid="submitted && !draft.name.trim()" />
        <FieldError v-if="submitted && !draft.name.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <div class="grid gap-2">
        <ModelChoice v-model="draft.model" :models="models" :submitted="submitted" :disabled="busy || locked" />
        <Button v-if="!locked && !models.length" type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" :disabled="busy || listing.busy.value || !draft.credentialId" @click="listing.save(null)">
          <Spinner v-if="listing.busy.value" aria-hidden="true" />{{ i18n.t('aiShowModels') }}
        </Button>
        <WorkspaceNotice v-if="listing.message.value" tone="error" :text="i18n.t(listing.message.value)" />
      </div>
      <KeyChoice v-model="draft.credentialId" :ai="ai" :provider="draft.provider" :submitted="submitted" :disabled="busy || locked" />
      <ModelOptions v-model="draft" :submitted="submitted" :disabled="busy || locked" />
    </FieldGroup>
    <template v-if="!locked">
      <div v-if="!dirty" class="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="testing.busy.value" @click="testing.save(null)"><Spinner v-if="testing.busy.value" aria-hidden="true" />{{ i18n.t('workspaceAiTest') }}</Button>
        <ConfirmAction v-if="!isDefault && !model.groups" destructive :title="i18n.t('workspaceAiDeleteProfile')" :target="model.name" :description="i18n.t('workspaceAiDeleteProfileEffect')" :confirm-label="i18n.t('workspaceAiDeleteProfile')"
          :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" @confirm="done => removing.save(done)">
          <Button type="button" variant="ghost" size="sm" class="text-destructive pointer-coarse:h-11">{{ i18n.t('workspaceAiDeleteProfile') }}</Button>
        </ConfirmAction>
        <p v-else class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiProfileInUse') }}</p>
        <WorkspaceNotice v-if="testing.message.value" tone="error" class="basis-full" :text="i18n.t(testing.message.value)" />
      </div>
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiSaveVerifies') }}</p>
    </template>
  </DraftForm>
</template>
