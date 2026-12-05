<script setup lang="ts">
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useHostedSession } from './session'
import { useRequestTask } from './useRequestTask'

withDefaults(defineProps<{ prompt?: MessageKey }>(), { prompt: 'workspaceSignInRequired' })
const route = useRoute()
const session = useHostedSession()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()

function signIn() {
  return run(signal => session.signIn(route.fullPath, signal), undefined, 'savedSignInFailed')
}
</script>

<template>
  <WorkspaceNotice :text="i18n.t(prompt)">
    <Button size="sm" type="button" :disabled="busy" @click="signIn">{{ i18n.t('savedSignIn') }}</Button>
  </WorkspaceNotice>
  <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
</template>
