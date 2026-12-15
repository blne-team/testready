<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import TutorSubmissionNotice from './TutorSubmissionNotice.vue'
import type { Conversation } from './useConversation'

defineProps<{ conversation: Conversation; canAsk: boolean; firstRequest?: boolean; canvas?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <TutorSubmissionNotice :canvas="canvas" :pending="conversation.pending.value" :streaming="conversation.streaming.value" :steers="conversation.steers.value" :failed="conversation.failed.value"
    :busy="conversation.busy.value" :can-retry="canAsk && conversation.available.value" :can-edit="!!conversation.failed.value?.prompt.text && (!firstRequest || !!conversation.turns.value.length)"
    @retry="conversation.retry()" @edit="conversation.editFailed()"><slot /></TutorSubmissionNotice>
  <p v-if="conversation.controlError.value" role="status" class="text-sm text-muted-foreground">{{ i18n.t(conversation.controlError.value) }}</p>
  <WorkspaceNotice v-if="conversation.unavailable.value" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
  <WorkspaceNotice v-else-if="conversation.message.value && !conversation.pending.value && !conversation.failed.value" :text="i18n.t(conversation.message.value)" tone="error">
    <Button v-if="conversation.openId.value && !conversation.summary.value" variant="outline" size="sm" @click="conversation.open(conversation.openId.value)">{{ i18n.t('commonRetry') }}</Button>
    <Button v-else-if="firstRequest && !conversation.turns.value.length && conversation.failure.value?.code !== 'ai_unavailable'" variant="outline" size="sm"
      :disabled="conversation.busy.value" @click="conversation.ask({ text: '' })">{{ i18n.t('commonRetry') }}</Button>
  </WorkspaceNotice>
</template>
