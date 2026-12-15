<script setup lang="ts">
import { ref } from 'vue'
import { Flag } from '@lucide/vue'
import type { TutorConversationTurn } from '@testready/shared'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'

/**
 * Shares one tutor turn with the site owner once the learner confirms. `run` is the conversation's request task, so the
 * conversation waits while the report is sent; a refused session goes to it, and any other failure is shown here.
 */
const props = defineProps<{
  turn: TutorConversationTurn
  busy: boolean
  run: (task: (signal: AbortSignal) => Promise<void>) => Promise<void>
  report: (turnId: string, signal: AbortSignal) => Promise<void>
}>()
const i18n = useI18nStore()
const confirming = ref(false)
const failed = ref(false)

function share() {
  if (props.busy) return
  void props.run(async signal => {
    try {
      await props.report(props.turn.id, signal)
      if (!signal.aborted) confirming.value = false
    } catch (error) {
      if (error instanceof HostedRequestError && (error.status === 401 || error.status === 403)) throw error
      if (!signal.aborted) failed.value = true
    }
  })
}

function confirm(open: boolean) {
  confirming.value = open
  failed.value = false
}
</script>

<template>
  <p v-if="turn.reported" class="text-xs text-muted-foreground" role="status">{{ i18n.t('workspaceTutorReported') }}</p>
  <div v-else-if="confirming" class="grid gap-2 rounded-lg border p-3 text-sm">
    <p>{{ i18n.t('workspaceTutorReportConsent') }}</p>
    <div class="flex flex-wrap gap-2">
      <Button size="sm" :disabled="busy" @click="share">{{ i18n.t('workspaceTutorReportShare') }}</Button>
      <Button variant="ghost" size="sm" :disabled="busy" @click="confirm(false)">{{ i18n.t('commonCancel') }}</Button>
    </div>
    <WorkspaceNotice v-if="failed" :text="i18n.t('workspaceTutorReportError')" tone="error" />
  </div>
  <Button v-else variant="ghost" size="xs" class="justify-self-start text-muted-foreground" :disabled="busy" @click="confirm(true)">
    <Flag aria-hidden="true" />{{ i18n.t('workspaceTutorReport') }}
  </Button>
</template>
