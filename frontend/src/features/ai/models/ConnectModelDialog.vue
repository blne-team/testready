<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { aiEndpointError, aiFieldLimits, aiProvidersFor, hostedAiProfileDefaults, hostedAiProviders, newId, type AiConfiguration, type HostedAiProvider } from '@testready/shared'
import { HostedRequestError } from '@/app/requests/http'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import StepTrack from '@/ui/page/StepTrack.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import SwitchField from '@/ui/controls/SwitchField.vue'
import { aiApi } from '../api'
import ModelChoice from './ModelChoice.vue'
import { freeKeyName, providerName } from '../names'
import NewKeyFields from '../keys/NewKeyFields.vue'
import { useAiChange } from '../useAi'

/** Connects a model in three steps, who runs it, the organization's key for them, and which of their models, and opens it. */
const props = defineProps<{ ai: AiConfiguration }>()
const i18n = useI18nStore()
const id = useId()
const router = useRouter()
const change = useAiChange()
const steps = ['workspaceAiProvider', 'workspaceAiKeyLabel', 'configSectionModel'] as const satisfies readonly TextKey[]
const open = ref(false)
const step = ref(0)
const submitted = ref(false)
const form = useTemplateRef<HTMLFormElement>('form')
const newKey = useTemplateRef('newKey')

const usable = computed(() => aiProvidersFor('text').filter(entry => !hostedAiProviders[entry].baseURL || !aiEndpointError(props.ai.endpointPolicy, entry, hostedAiProviders[entry].baseURL)))
const provider = ref<HostedAiProvider>('openai')
/** Keys entered before that fit the provider; an empty choice is a new one. */
const fitting = computed(() => props.ai.credentials.filter(key => !aiEndpointError(props.ai.endpointPolicy, provider.value, key.endpoint)))
const credentialId = ref('')
const typed = ref({ endpoint: '', apiKey: '' })
const models = ref<string[]>([])
const model = ref('')
const name = ref('')
const everyone = ref(true)
/** What a model is called without the names of who made it. */
const shortName = computed(() => model.value.trim().split('/').at(-1)!.slice(0, aiFieldLimits.nameChars))

async function go(to: number) {
  submitted.value = false
  saving.clear()
  step.value = to
  await nextTick()
  form.value?.querySelector<HTMLElement>('[role=radio][data-state=checked], input:not([type=hidden])')?.focus()
}
function begin() {
  provider.value = usable.value[0]!
  typed.value = { endpoint: '', apiKey: '' }
  model.value = name.value = ''
  everyone.value = !props.ai.available
  void go(0)
}

/** Stores the key, unless one was chosen, and asks the provider for its models. A key the provider refuses is taken back. */
async function listModels(entered: { endpoint: string; apiKey: string } | null, signal: AbortSignal) {
  const key = entered ? newId() : credentialId.value
  let { revision } = props.ai
  if (entered) ({ revision } = await change((at, abort) => aiApi.addKey({ ...entered, id: key, name: freeKeyName(props.ai, entered.endpoint), revision: at }, abort), signal, ai => ai.credentials.map(entry => entry.id)))
  try {
    models.value = await aiApi.models({ provider: provider.value, credentialId: key, revision }, signal)
  } catch (error) {
    // Some providers list nothing: the model is typed, and tried when it is saved.
    if (!(error instanceof HostedRequestError)) throw error
    if (error.code !== 'ai_provider_failed') {
      if (entered) await change((at, abort) => aiApi.deleteKey(key, at, abort), signal)
      throw error
    }
    models.value = []
  }
  credentialId.value = key
}
async function saveModel(signal: AbortSignal) {
  const profile = {
    ...hostedAiProfileDefaults, provider: provider.value, credentialId: credentialId.value, model: model.value.trim(), name: name.value.trim() || shortName.value, makeDefault: everyone.value,
    maxTokens: null, temperature: null, topP: null, reasoningEffort: null,
  }
  const saved = newId()
  await change((revision, abort) => aiApi.saveModel(saved, { ...profile, revision }, abort), signal, ai => ai.profiles.map(entry => entry.id))
  return saved
}
const saving = useSave(async (work: (signal: AbortSignal) => Promise<string | void>, signal) => work(signal), {
  onSaved(saved) {
    if (!saved) return go(2)
    open.value = false
    toast.success(i18n.t('aiConnected', { name: name.value.trim() || shortName.value }))
    // What offered this may be gone by now, as there is a model.
    return router.push({ name: 'ai', params: { section: 'models', item: saved } })
  },
  fallback: 'workspaceAiProviderError',
})
const { busy, message } = saving
const forward = [
  () => {
    credentialId.value = fitting.value[0]?.id ?? ''
    void go(1)
  },
  () => {
    const entered = credentialId.value ? null : newKey.value?.ready()
    if (credentialId.value || entered) saving.save(signal => listModels(entered ?? null, signal))
  },
  () => { if (model.value.trim()) saving.save(saveModel) },
] as const
function submit() {
  submitted.value = true
  forward[step.value as 0 | 1 | 2]()
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="shown => { if (shown) begin() }">
    <DialogTrigger as-child><slot /></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" @interact-outside="step && $event.preventDefault()">
      <form ref="form" class="grid gap-5" novalidate :aria-busy="busy" @submit.prevent="submit">
        <StepTrack :steps="steps.map(key => i18n.t(key))" :at="step" :label="i18n.t('aiConnect')" class="pe-8" />
        <DialogHeader>
          <DialogTitle>{{ i18n.t((['aiConnectProvider', hostedAiProviders[provider].baseURL ? 'aiConnectKey' : 'aiConnectOther', 'aiConnectModel'] as const)[step]!, { provider: providerName(i18n, provider) }) }}</DialogTitle>
          <DialogDescription>{{ i18n.t((['aiConnectProviderHint', 'aiKeySafe', 'workspaceAiSaveVerifies'] as const)[step]!) }}</DialogDescription>
        </DialogHeader>

        <RadioGroup v-if="step === 0" v-model="provider" class="grid gap-2 sm:grid-cols-2" :aria-label="i18n.t('workspaceAiProvider')">
          <label v-for="entry in usable" :key="entry" class="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm font-medium transition-colors has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
            <RadioGroupItem :value="entry" />{{ providerName(i18n, entry) }}
          </label>
        </RadioGroup>

        <FieldGroup v-else-if="step === 1">
          <RadioGroup v-if="fitting.length" v-model="credentialId" class="gap-2" :aria-label="i18n.t('workspaceAiKeyLabel')" :disabled="busy">
            <label v-for="key in [...fitting, null]" :key="key?.id ?? ''" class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
              <RadioGroupItem :value="key?.id ?? ''" />
              <span v-if="key" class="grid min-w-0"><span class="font-medium wrap-anywhere"><bdi>{{ key.name }}</bdi></span><span class="text-xs wrap-anywhere" dir="ltr">{{ key.endpoint }}</span></span>
              <span v-else class="font-medium">{{ i18n.t('aiKeyNew') }}</span>
            </label>
          </RadioGroup>
          <NewKeyFields v-if="!credentialId" ref="newKey" v-model="typed" :provider="provider" :policy="ai.endpointPolicy" :submitted="submitted" :disabled="busy" />
        </FieldGroup>

        <FieldGroup v-else>
          <ModelChoice v-model="model" :models="models" :submitted="submitted" :disabled="busy" />
          <Field>
            <FieldLabel :for="`${id}-name`">{{ i18n.t('workspaceAiProfileName') }}</FieldLabel>
            <Input :id="`${id}-name`" v-model="name" dir="auto" autocomplete="off" :maxlength="aiFieldLimits.nameChars" :placeholder="shortName" :disabled="busy" />
          </Field>
          <SwitchField v-if="ai.defaultProfileId" v-model="everyone" :label="i18n.t('workspaceAiMakeDefault')" :hint="i18n.t('workspaceAiMakeDefaultHint')" :disabled="busy" />
        </FieldGroup>

        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <Button v-if="step" type="button" variant="outline" :disabled="busy" @click="go(step - 1)">{{ i18n.t('commonBack') }}</Button>
          <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(step === 2 ? 'aiConnect' : 'commonNext') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
