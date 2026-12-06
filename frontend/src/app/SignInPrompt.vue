<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useSignIn } from './useSignIn'

withDefaults(defineProps<{ prompt?: MessageKey }>(), { prompt: 'workspaceSignInRequired' })
const i18n = useI18nStore()
const { busy, message, signIn } = useSignIn()
</script>

<template>
  <WorkspaceNotice :text="i18n.t(prompt)">
    <Button size="sm" type="button" :disabled="busy" @click="signIn">{{ i18n.t('savedSignIn') }}</Button>
  </WorkspaceNotice>
  <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
</template>
