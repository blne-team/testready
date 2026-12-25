<script setup lang="ts">
import { computed, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiEndpointError, aiFieldLimits, aiProvidersFor, hostedAiProviders, speechLimits, type AiCapability, type AiConfiguration, type AiMediaInput } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { mediaLabels } from '@/app/content/mediaLabels'
import { useOrganization } from '@/app/access/organization'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { aiApi } from '../api'
import KeyChoice from '../keys/KeyChoice.vue'
import LanguageVoices, { paceValid } from './LanguageVoices.vue'
import { mediaWords } from './mediaWords'
import { providerName } from '../names'
import { useAiChange, useAiPart } from '../useAi'

/** One capability beyond text: who provides it, on which key and model and, for speech, in which voices. */
const props = defineProps<{ ai: AiConfiguration; capability: AiCapability }>()
type Setting = Omit<AiMediaInput, 'revision'>
const i18n = useI18nStore()
const id = useId()
const locked = !useOrganization().may('ai.config.write')
const change = useAiChange()
const saved = computed(() => props.ai.media.find(entry => entry.capability === props.capability))
const pace = speechLimits.speed

function settingOf(ai: AiConfiguration): Setting {
  const setting = ai.media.find(entry => entry.capability === props.capability)
  if (setting) {
    const { provider, credentialId, model, voice, voices } = setting
    return { provider, credentialId, model, voice, voices }
  }
  // What is off starts from a provider the organization has a key for.
  const providers = aiProvidersFor(props.capability)
  const provider = providers.find(entry => ai.credentials.some(key => !aiEndpointError(ai.endpointPolicy, entry, key.endpoint))) ?? providers[0]!
  return { provider, credentialId: '', model: '', voice: null, voices: [] }
}
const send = (value: Setting, revision: number, signal: AbortSignal) => aiApi.saveMedia(props.capability, {
  ...value, model: value.model.trim(), voice: value.voice?.trim() || null, revision,
  voices: value.voices.map(entry => ({ ...entry, voice: entry.voice.trim(), speed: hostedAiProviders[value.provider].speechSpeed ? entry.speed : pace.normal })),
}, signal)
const part = useAiPart(() => props.ai, settingOf, send)
const { draft, busy } = part
const paced = computed(() => hostedAiProviders[draft.value.provider].speechSpeed)
const voicesValid = computed(() => draft.value.voices.every(({ voice, speed }) => !!voice.trim() && (!paced.value || paceValid(speed))))
const valid = computed(() => !!draft.value.credentialId && !!draft.value.model.trim() && voicesValid.value)

/** Turns it off (`to` null), or back `to` what it was. */
const turning = useSave(({ to }: { to: Setting | null; before: Setting }, signal) => change((revision, abort) => to ? send(to, revision, abort) : aiApi.removeMedia(props.capability, revision, abort), signal, settingOf), {
  onSaved(_answer, { to, before }) {
    if (!to) toast.success(i18n.t('workspaceAiMediaRemoved', { capability: i18n.t(mediaLabels[props.capability]) }), { action: { label: i18n.t('commonUndo'), onClick: () => turning.save({ to: before, before }) } })
  },
})
</script>

<template>
  <DraftForm :part="part" :valid="valid" :locked="locked" :save-label="saved ? undefined : i18n.t('workspaceAiMediaTurnOn')">
    <template #default="{ submitted }">
      <div class="grid gap-1">
        <h3 class="text-lg font-semibold">{{ i18n.t(mediaLabels[capability]) }}</h3>
        <p class="text-sm text-muted-foreground">{{ i18n.t(mediaWords[capability]) }}</p>
      </div>
      <FieldGroup>
        <Field>
          <FieldLabel :for="`${id}-provider`">{{ i18n.t('workspaceAiProvider') }}</FieldLabel>
          <NativeSelect :id="`${id}-provider`" :model-value="draft.provider" :disabled="busy || locked" @update:model-value="value => { draft.provider = value as Setting['provider']; draft.credentialId = '' }">
            <NativeSelectOption v-for="entry in aiProvidersFor(capability)" :key="entry" :value="entry">{{ providerName(i18n, entry) }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <KeyChoice v-model="draft.credentialId" :ai="ai" :provider="draft.provider" :submitted="submitted" :disabled="busy || locked" />
        <Field :data-invalid="(submitted && !draft.model.trim()) || undefined">
          <FieldLabel :for="`${id}-model`">{{ i18n.t('configSectionModel') }}</FieldLabel>
          <Input :id="`${id}-model`" v-model="draft.model" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" :maxlength="aiFieldLimits.modelChars" :disabled="busy || locked" :aria-invalid="submitted && !draft.model.trim()" />
          <FieldError v-if="submitted && !draft.model.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
        </Field>
        <template v-if="capability === 'speech'">
          <Field>
            <FieldLabel :for="`${id}-voice`">{{ i18n.t('workspaceAiVoice') }}</FieldLabel>
            <Input :id="`${id}-voice`" :model-value="draft.voice ?? ''" dir="ltr" autocomplete="off" spellcheck="false" :maxlength="aiFieldLimits.voiceChars" :disabled="busy || locked"
              :placeholder="hostedAiProviders[draft.provider].voice ?? i18n.t('workspaceAiAutomatic')" :aria-describedby="`${id}-voice-note`" @update:model-value="value => draft.voice = String(value) || null" />
            <FieldDescription :id="`${id}-voice-note`">{{ i18n.t('workspaceAiVoiceHint') }}</FieldDescription>
          </Field>
          <LanguageVoices v-model="draft.voices" :paced="paced" :submitted="submitted" :disabled="busy || locked" />
        </template>
      </FieldGroup>
      <WorkspaceNotice v-if="turning.message.value" tone="error" :text="i18n.t(turning.message.value)" />
    </template>
    <template #actions>
      <Button v-if="saved" type="button" variant="ghost" :disabled="busy || turning.busy.value" @click="turning.save({ to: null, before: settingOf(ai) })">{{ i18n.t('workspaceAiMediaTurnOff') }}</Button>
    </template>
  </DraftForm>
</template>
