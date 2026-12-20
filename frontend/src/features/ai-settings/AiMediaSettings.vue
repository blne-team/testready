<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import equal from 'fast-deep-equal'
import {
  aiCapabilities, aiFieldLimits, aiProvidersFor, hostedAiProviders, speechLimits, supportedLocales, type AiCapability, type AiMediaInput, type HostedAiSettingsView,
} from '@testready/shared'
import AiProviderFields from './AiProviderFields.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { ChevronDown, Plus, X } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import PageHeader from '@/ui/PageHeader.vue'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { aiApi } from './api'
import { mediaIcons, mediaLabels } from '@/app/mediaLabels'

/**
 * The media capabilities the site offers (speech, transcription and images): for each, the provider, the stored key whose
 * endpoint it uses, the model and, for speech, the voice and the voices of particular languages with their pace. A capability without a
 * setting is off.
 */
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
/** The capability whose save or removal reported the last message. */
const active = ref<AiCapability | null>(null)
type Draft = Omit<AiMediaInput, 'revision'>

const saved = (capability: AiCapability) => props.snapshot.media.find(setting => setting.capability === capability)
function draftOf(capability: AiCapability): Draft {
  const setting = saved(capability)
  if (setting) {
    const { provider, credentialId, model, voice, voices } = setting
    return { provider, credentialId, model, voice, voices: voices.map(entry => ({ ...entry })) }
  }
  return { provider: aiProvidersFor(capability)[0]!, credentialId: '', model: '', voice: null, voices: [] }
}
const drafts = ref(Object.fromEntries(aiCapabilities.map(capability => [capability, draftOf(capability)])) as Record<AiCapability, Draft>)
// A successful save advances the shared revision. Keep edits in the other rows.
watch(() => props.snapshot, () => {
  if (active.value) drafts.value[active.value] = draftOf(active.value)
  active.value = null
})
const changed = (capability: AiCapability) => !equal(drafts.value[capability], draftOf(capability))
const dirty = computed(() => aiCapabilities.some(changed))
const pace = speechLimits.speed
/** Whether `draft`'s provider takes a pace; one that does not speaks every language at its own. */
const takesPace = (draft: Draft) => hostedAiProviders[draft.provider].speechSpeed
const complete = (draft: Draft) => !!draft.credentialId && !!draft.model.trim()
  && draft.voices.every(entry => !!entry.voice.trim() && (!takesPace(draft) || (entry.speed >= pace.min && entry.speed <= pace.max)))

/** Speech's next language voice: the first language without one. */
function addVoice() {
  const voices = drafts.value.speech.voices
  const language = supportedLocales.find(locale => !voices.some(entry => entry.language === locale.code))
  if (language) voices.push({ language: language.code, voice: '', speed: pace.normal })
}
const localeName = (code: string) => supportedLocales.find(locale => locale.code === code)?.nativeName ?? code

function save(capability: AiCapability) {
  const draft = drafts.value[capability]
  if (!complete(draft)) return
  active.value = capability
  const input = {
    ...draft, model: draft.model.trim(), voice: draft.voice?.trim() || null,
    voices: draft.voices.map(entry => ({ ...entry, voice: entry.voice.trim(), speed: takesPace(draft) ? entry.speed : pace.normal })),
    revision: props.snapshot.revision,
  }
  return run(async signal => {
    const view = await aiApi.saveMedia(capability, input, signal)
    if (signal.aborted) return
    emit('saved', view)
    toast.success(i18n.t('workspaceAiMediaSaved', { capability: i18n.t(mediaLabels[capability]) }))
  }, 'workspaceAiSaveError')
}

function turnOff(capability: AiCapability) {
  active.value = capability
  return run(async signal => {
    const view = await aiApi.removeMedia(capability, props.snapshot.revision, signal)
    if (signal.aborted) return
    emit('saved', view)
    toast.success(i18n.t('workspaceAiMediaRemoved', { capability: i18n.t(mediaLabels[capability]) }))
  }, 'workspaceAiSaveError')
}
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <DiscardChangesGuard :dirty="canEdit && dirty" />
    <PageHeader :title="i18n.t('workspaceAiMedia')" :description="i18n.t('workspaceAiMediaIntro')" />
    <div class="divide-y border-y">
      <Collapsible v-for="capability in aiCapabilities" :key="capability">
        <CollapsibleTrigger as-child>
          <Button variant="ghost" type="button" class="group h-auto w-full justify-start gap-3 py-4 text-start whitespace-normal">
            <component :is="mediaIcons[capability]" class="size-5 text-muted-foreground" aria-hidden="true" />
            <span class="grid min-w-0 flex-1 gap-1 wrap-anywhere">
              <span>{{ i18n.t(mediaLabels[capability]) }}</span>
              <bdi v-if="saved(capability)" class="font-normal text-muted-foreground">{{ saved(capability)?.model }}</bdi>
            </span>
            <Badge :variant="saved(capability) ? 'secondary' : 'outline'">{{ i18n.t(saved(capability) ? 'workspaceAiMediaOn' : 'workspaceAiMediaOff') }}</Badge>
            <ChevronDown class="group-data-[state=open]:rotate-180" aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent class="grid gap-4 px-3 pt-2 pb-6">
          <form :aria-busy="busy && active === capability" novalidate @submit.prevent="save(capability)">
            <FieldSet :disabled="busy || !canEdit" :aria-label="i18n.t(mediaLabels[capability])">
              <FieldGroup class="grid gap-4 sm:grid-cols-2">
                <AiProviderFields v-model="drafts[capability]" :use="capability" :snapshot="snapshot" />
                <Field>
                  <FieldLabel :for="`${id}-${capability}-model`">{{ i18n.t('configSectionModel') }}</FieldLabel>
                  <Input :id="`${id}-${capability}-model`" v-model="drafts[capability].model" autocomplete="off" autocapitalize="off" spellcheck="false"
                    :maxlength="aiFieldLimits.modelChars" />
                </Field>
                <Field v-if="capability === 'speech'">
                  <FieldLabel :for="`${id}-${capability}-voice`">{{ i18n.t('workspaceAiVoice') }}</FieldLabel>
                  <Input :id="`${id}-${capability}-voice`" :model-value="drafts[capability].voice ?? ''" autocomplete="off" spellcheck="false"
                    :maxlength="aiFieldLimits.voiceChars" :placeholder="hostedAiProviders[drafts[capability].provider].voice ?? i18n.t('workspaceAiAutomatic')"
                    @update:model-value="value => drafts[capability].voice = String(value) || null" />
                  <FieldDescription>{{ i18n.t('workspaceAiVoiceHint') }}</FieldDescription>
                </Field>
                <Field v-if="capability === 'speech'" class="sm:col-span-2">
                  <FieldLabel :id="`${id}-voices`">{{ i18n.t('workspaceAiLanguageVoices') }}</FieldLabel>
                  <FieldDescription>{{ i18n.t('workspaceAiLanguageVoicesHint') }}</FieldDescription>
                  <ul v-if="drafts.speech.voices.length" class="grid gap-2" :aria-labelledby="`${id}-voices`">
                    <li v-for="(entry, index) in drafts.speech.voices" :key="index" class="grid gap-2"
                      :class="takesPace(drafts.speech) ? 'grid-cols-[auto_minmax(0,1fr)_5rem_auto]' : 'grid-cols-[auto_minmax(0,1fr)_auto]'">
                      <NativeSelect v-model="entry.language" :aria-label="i18n.t('workspaceAiVoiceLanguage')">
                        <NativeSelectOption v-for="locale in supportedLocales" :key="locale.code" :value="locale.code" :lang="locale.code"
                          :disabled="locale.code !== entry.language && drafts.speech.voices.some(other => other.language === locale.code)">
                          {{ locale.nativeName }}
                        </NativeSelectOption>
                      </NativeSelect>
                      <Input v-model="entry.voice" autocomplete="off" spellcheck="false" :maxlength="aiFieldLimits.voiceChars"
                        :aria-label="`${i18n.t('workspaceAiVoice')} · ${localeName(entry.language)}`" />
                      <Input v-if="takesPace(drafts.speech)" v-model.number="entry.speed" type="number" inputmode="decimal"
                        :min="pace.min" :max="pace.max" :step="pace.step"
                        :aria-label="i18n.t('workspaceAiVoicePace', { language: localeName(entry.language) })" />
                      <Button variant="ghost" size="icon" type="button"
                        :aria-label="i18n.t('workspaceAiRemoveLanguageVoice', { language: localeName(entry.language) })"
                        @click="drafts.speech.voices.splice(index, 1)">
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  </ul>
                  <div>
                    <Button variant="outline" size="sm" type="button" :disabled="drafts.speech.voices.length >= supportedLocales.length" @click="addVoice">
                      <Plus aria-hidden="true" />{{ i18n.t('workspaceAiAddLanguageVoice') }}
                    </Button>
                  </div>
                </Field>
              </FieldGroup>
              <div v-if="canEdit" class="flex flex-wrap items-center gap-2">
                <Button type="submit" :disabled="busy || !complete(drafts[capability]) || (!!saved(capability) && !changed(capability))">
                  {{ i18n.t(saved(capability) ? 'workspaceAiMediaSave' : 'workspaceAiMediaTurnOn') }}
                </Button>
                <Button v-if="saved(capability)" variant="ghost" type="button" :disabled="busy" @click="turnOff(capability)">{{ i18n.t('workspaceAiMediaTurnOff') }}</Button>
                <Button v-if="changed(capability)" variant="ghost" type="button" @click="drafts[capability] = draftOf(capability)">
                  {{ i18n.t('commonDiscardChanges') }}
                </Button>
              </div>
            </FieldSet>
          </form>
          <WorkspaceNotice v-if="message && active === capability" tone="error" :text="i18n.t(message)">
            <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
          </WorkspaceNotice>
        </CollapsibleContent>
      </Collapsible>
    </div>
  </section>
</template>
