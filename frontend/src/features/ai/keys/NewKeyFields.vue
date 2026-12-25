<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'
import { aiFieldLimits, allowsAiEndpoint, hostedAiProviders, normalizeAiEndpoint, suggestedAiEndpoints, type AiEndpointPolicy, type AiProvider } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** A key as someone enters it for `provider`: the address, when the provider has none of its own, and the key itself. */
const typed = defineModel<{ endpoint: string; apiKey: string }>({ required: true })
const props = defineProps<{ provider: AiProvider; policy: AiEndpointPolicy; submitted: boolean; disabled: boolean }>()
const i18n = useI18nStore()
const id = useId()
const shown = ref(false)
const own = computed(() => hostedAiProviders[props.provider].baseURL)
/** The address the key is for, or null while what is typed is none we may use. */
const address = computed(() => {
  const endpoint = own.value ?? normalizeAiEndpoint(typed.value.endpoint)
  return endpoint && allowsAiEndpoint(props.policy, endpoint) ? endpoint : null
})
defineExpose({ ready: () => address.value && typed.value.apiKey.trim() ? { endpoint: address.value, apiKey: typed.value.apiKey.trim() } : null })
</script>

<template>
  <Field v-if="!own" :data-invalid="(submitted && !address) || undefined">
    <FieldLabel :for="`${id}-address`">{{ i18n.t('aiAddress') }}</FieldLabel>
    <Input v-if="policy.any" :id="`${id}-address`" v-model="typed.endpoint" type="url" dir="ltr" placeholder="https://" autocomplete="off" :disabled="disabled" :aria-invalid="submitted && !address" :aria-describedby="`${id}-address-note`" />
    <NativeSelect v-else :id="`${id}-address`" v-model="typed.endpoint" dir="ltr" :disabled="disabled" :aria-describedby="`${id}-address-note`">
      <NativeSelectOption value="" disabled />
      <NativeSelectOption v-for="endpoint in suggestedAiEndpoints(policy)" :key="endpoint" :value="endpoint">{{ endpoint }}</NativeSelectOption>
    </NativeSelect>
    <FieldError v-if="submitted && !address" :id="`${id}-address-note`">{{ i18n.t('workspaceAiEndpointInvalid') }}</FieldError>
    <FieldDescription v-else :id="`${id}-address-note`">{{ i18n.t('workspaceAiEndpointHint') }}</FieldDescription>
  </Field>
  <Field :data-invalid="(submitted && !typed.apiKey.trim()) || undefined">
    <FieldLabel :for="`${id}-key`">{{ i18n.t('workspaceAiKeyLabel') }}</FieldLabel>
    <InputGroup>
      <InputGroupInput :id="`${id}-key`" v-model="typed.apiKey" dir="ltr" :type="shown ? 'text' : 'password'" autocomplete="off" data-1p-ignore spellcheck="false" autocapitalize="off"
        :maxlength="aiFieldLimits.apiKeyChars" :disabled="disabled" :aria-invalid="submitted && !typed.apiKey.trim()" :aria-describedby="submitted && !typed.apiKey.trim() ? `${id}-key-wrong` : undefined" />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" class="pointer-coarse:size-11" :aria-label="i18n.t(shown ? 'workspaceAiHideKey' : 'workspaceAiShowKey')" @click="shown = !shown"><EyeOff v-if="shown" aria-hidden="true" /><Eye v-else aria-hidden="true" /></InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
    <FieldError v-if="submitted && !typed.apiKey.trim()" :id="`${id}-key-wrong`">{{ i18n.t('contentFieldRequired') }}</FieldError>
  </Field>
</template>
