<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from 'vue'
import { toast } from 'vue-sonner'
import { aiFieldLimits, aiProviderIds, allowsAiEndpoint, hostedAiProviders, newId, type AiConfiguration, type AiProvider } from '@testready/shared'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { aiApi } from '../api'
import { addressName, freeKeyName, providerName } from '../names'
import NewKeyFields from './NewKeyFields.vue'
import { useAiChange } from '../useAi'

/** Enters a key, for `provider` where the page already knows it. It is tried when something first uses it. */
const props = defineProps<{ ai: AiConfiguration; provider?: AiProvider }>()
const emit = defineEmits<{ added: [id: string] }>()
const i18n = useI18nStore()
const id = useId()
const change = useAiChange()
const open = ref(false)
const usable = computed(() => aiProviderIds.filter(provider => !hostedAiProviders[provider].baseURL || allowsAiEndpoint(props.ai.endpointPolicy, hostedAiProviders[provider].baseURL)))
const provider = ref<AiProvider>('openai')
const typed = ref({ endpoint: '', apiKey: '' })
const name = ref('')
const submitted = ref(false)
const fields = useTemplateRef('fields')
const { busy, message, save, clear } = useSave(async (key: { id: string; endpoint: string; name: string; apiKey: string }, signal) => {
  await change((revision, abort) => aiApi.addKey({ ...key, revision }, abort), signal, ai => ai.credentials.map(entry => entry.id))
  return key.id
}, {
  onSaved(added) {
    open.value = false
    toast.success(i18n.t('workspaceAiKeyAdded'))
    emit('added', added)
  },
})
function begin() {
  provider.value = props.provider ?? usable.value[0]!
  typed.value = { endpoint: '', apiKey: '' }
  name.value = ''
  submitted.value = false
  clear()
}
function submit() {
  submitted.value = true
  const key = fields.value?.ready()
  if (key) save({ ...key, id: newId(), name: name.value.trim() || freeKeyName(props.ai, key.endpoint) })
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="shown => { if (shown) begin() }">
    <DialogTrigger as-child><slot /></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
      <form class="grid gap-5" novalidate @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('workspaceAiAddKey') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('aiKeySafe') }}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field v-if="!props.provider">
            <FieldLabel :for="`${id}-provider`">{{ i18n.t('workspaceAiProvider') }}</FieldLabel>
            <NativeSelect :id="`${id}-provider`" v-model="provider" :disabled="busy">
              <NativeSelectOption v-for="entry in usable" :key="entry" :value="entry">{{ providerName(i18n, entry) }}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <NewKeyFields ref="fields" v-model="typed" :provider="provider" :policy="ai.endpointPolicy" :submitted="submitted" :disabled="busy" />
          <Field>
            <FieldLabel :for="`${id}-name`">{{ i18n.t('workspaceAiKeyName') }}</FieldLabel>
            <Input :id="`${id}-name`" v-model="name" dir="auto" autocomplete="off" :maxlength="aiFieldLimits.nameChars" :placeholder="hostedAiProviders[provider].baseURL ? addressName(hostedAiProviders[provider].baseURL!) : ''" :disabled="busy" />
          </Field>
        </FieldGroup>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter><Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('workspaceAiSaveKey') }}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
