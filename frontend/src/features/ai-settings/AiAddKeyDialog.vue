<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { Eye, EyeOff, Plus } from '@lucide/vue'
import {
  aiFieldLimits, aiProviderIds, allowsAiEndpoint, hostedAiProviders, newId, normalizeAiEndpoint, suggestedAiEndpoints,
  type AiProvider, type HostedAiSettingsView,
} from '@testready/shared'
import { aiEndpointLabel, providerName } from './endpointLabel'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { aiApi } from './api'

const props = defineProps<{ snapshot: HostedAiSettingsView }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const policy = computed(() => props.snapshot.endpointPolicy)
const providers = computed(() => aiProviderIds.filter(id => {
  const root = hostedAiProviders[id].baseURL
  return root === null || allowsAiEndpoint(policy.value, root)
}))
const provider = ref<AiProvider>(providers.value[0]!)
const root = computed(() => hostedAiProviders[provider.value].baseURL)
const suggestions = computed(() => suggestedAiEndpoints(policy.value))
const adding = ref(false)
const endpoint = ref('')
const name = ref('')
const apiKey = ref('')
const showKey = ref(false)
const submitted = ref(false)
const normalizedEndpoint = computed(() => root.value ?? normalizeAiEndpoint(endpoint.value))

function open(value: boolean) {
  if (!value) return
  provider.value = providers.value[0]!
  endpoint.value = policy.value.endpoints[0] ?? ''
  name.value = ''
  apiKey.value = ''
  showKey.value = false
  submitted.value = false
  message.value = null
}

function addKey(done: () => void) {
  submitted.value = true
  const value = normalizedEndpoint.value
  if (!value || !allowsAiEndpoint(policy.value, value) || !name.value || !apiKey.value) return
  const input = { revision: props.snapshot.revision, id: newId(), endpoint: value, name: name.value, apiKey: apiKey.value }
  return run(async signal => {
    const view = await aiApi.addCredential(input, signal)
    if (signal.aborted) return
    done()
    emit('saved', view)
    toast.success(i18n.t('workspaceAiKeyAdded'))
  }, 'workspaceAiSaveError')
}

const error = computed(() => message.value && i18n.t(message.value))
</script>

<template>
  <Dialog v-if="policy.any || policy.endpoints.length" v-model:open="adding" @update:open="open">
    <DialogTrigger as-child>
      <Button class="h-auto whitespace-normal"><Plus aria-hidden="true" />{{ i18n.t('workspaceAiAddKey') }}</Button>
    </DialogTrigger>
    <DialogContent class="sm:max-w-md" @escape-key-down="busy && $event.preventDefault()">
      <form class="grid gap-6" novalidate :aria-busy="busy" @submit.prevent="addKey(() => { adding = false })">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('workspaceAiAddKey') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('workspaceAiAddKeyHint') }}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel :for="id + '-provider'">{{ i18n.t('workspaceAiProvider') }}</FieldLabel>
            <NativeSelect :id="id + '-provider'" v-model="provider" :disabled="busy">
              <NativeSelectOption v-for="choice in providers" :key="choice" :value="choice">
                {{ providerName(choice) }}
              </NativeSelectOption>
            </NativeSelect>
            <FieldDescription v-if="root">{{ root }}</FieldDescription>
          </Field>
          <Field v-if="!root" :data-invalid="(submitted && (!normalizedEndpoint || !allowsAiEndpoint(policy, normalizedEndpoint))) || undefined">
            <FieldLabel :for="id + '-endpoint'">{{ i18n.t('configSectionEndpoint') }}</FieldLabel>
            <template v-if="policy.any">
              <Input :id="id + '-endpoint'" v-model="endpoint" type="url" inputmode="url" :list="id + '-endpoints'" placeholder="https://"
                :disabled="busy" :aria-invalid="submitted && !normalizedEndpoint" />
              <datalist :id="id + '-endpoints'">
                <option v-for="value in suggestions" :key="value" :value="value">{{ aiEndpointLabel(value) }}</option>
              </datalist>
            </template>
            <NativeSelect v-else :id="id + '-endpoint'" v-model="endpoint" :disabled="busy">
              <NativeSelectOption v-for="value in suggestions" :key="value" :value="value">{{ value }}</NativeSelectOption>
            </NativeSelect>
            <FieldError v-if="submitted && !normalizedEndpoint">{{ i18n.t('workspaceAiEndpointInvalid') }}</FieldError>
            <FieldError v-else-if="submitted && normalizedEndpoint && !allowsAiEndpoint(policy, normalizedEndpoint)">
              {{ i18n.t('workspaceAiEndpointUnavailable') }}
            </FieldError>
            <FieldDescription v-else>{{ i18n.t('workspaceAiEndpointHint') }}</FieldDescription>
          </Field>
          <Field :data-invalid="(submitted && !name) || undefined">
            <FieldLabel :for="id + '-name'">{{ i18n.t('workspaceAiKeyName') }}</FieldLabel>
            <Input :id="id + '-name'" :model-value="name" :maxlength="aiFieldLimits.nameChars" autocomplete="off" :disabled="busy"
              :aria-invalid="submitted && !name" @update:model-value="name = String($event).trim()" />
            <FieldError v-if="submitted && !name">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <Field :data-invalid="(submitted && !apiKey) || undefined">
            <FieldLabel :for="id + '-key'">{{ i18n.t('workspaceAiNewKeyValue') }}</FieldLabel>
            <InputGroup>
              <InputGroupInput :id="id + '-key'" :model-value="apiKey" :type="showKey ? 'text' : 'password'" :aria-invalid="submitted && !apiKey"
                autocomplete="new-password" spellcheck="false" autocapitalize="off" :maxlength="aiFieldLimits.apiKeyChars" :disabled="busy"
                @update:model-value="apiKey = String($event).trim()" />
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" :aria-label="i18n.t(showKey ? 'workspaceAiHideKey' : 'workspaceAiShowKey')"
                  :aria-pressed="showKey" :disabled="!apiKey" @click="showKey = !showKey">
                  <EyeOff v-if="showKey" aria-hidden="true" />
                  <Eye v-else aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <FieldError v-if="submitted && !apiKey">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
        </FieldGroup>
        <WorkspaceNotice v-if="error" tone="error" :text="error">
          <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
        </WorkspaceNotice>
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button></DialogClose>
          <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('workspaceAiSaveKey') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
  <p v-else class="text-sm text-muted-foreground">{{ i18n.t('workspaceAiEndpointSetup') }}</p>
</template>
