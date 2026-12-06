<script setup lang="ts">
import { computed } from 'vue'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import PublicationBadge from './PublicationBadge.vue'
import ConfirmAction from './ConfirmAction.vue'
import { Button } from './components/button'

type Withdrawal = { label: MessageKey; description: MessageKey; target?: string; destructive?: boolean }
/**
 * The publication state of a draft-and-publish record with its Publish and Withdraw actions. Publish is the primary action
 * while a saved draft is ready to go live. With `publishConfirmation`, publishing first asks for confirmation with that
 * summary of what learners will see; Withdraw always asks.
 */
const props = withDefaults(defineProps<{
  revision: number | null
  publishedRevision: number | null
  canPublish: boolean
  busy: boolean
  publishDisabled?: boolean
  withdrawDisabled?: boolean
  publishLabel?: MessageKey
  publishConfirmation?: string
  withdrawal?: Withdrawal | false
  publishBlocker?: MessageKey
  error?: string | null
  hideBadge?: boolean
}>(), {
  publishLabel: 'learningPublish',
  withdrawal: () => ({ label: 'learningWithdraw', description: 'learningWithdrawConfirm' }),
})
const emit = defineEmits<{ status: [action: 'publish' | 'withdraw', done?: () => void] }>()
const i18n = useI18nStore()
const unpublished = computed(() => props.revision !== null && props.publishedRevision !== props.revision)
const ready = computed(() => !props.publishDisabled && !props.publishBlocker)
</script>

<template>
  <div v-if="canPublish" class="flex flex-wrap items-center gap-2">
    <PublicationBadge v-if="!hideBadge" :revision="revision" :published-revision="publishedRevision" />
    <ConfirmAction v-if="unpublished && publishConfirmation" :title="i18n.t(publishLabel)" :description="publishConfirmation"
      :confirm-label="i18n.t(publishLabel)" :busy="busy" :error="error" @confirm="done => emit('status', 'publish', done)">
      <Button type="button" :variant="ready ? 'default' : 'outline'" size="sm" :disabled="busy || !ready">{{ i18n.t(publishLabel) }}</Button>
    </ConfirmAction>
    <Button v-else-if="unpublished" type="button" :variant="ready ? 'default' : 'outline'" size="sm" :disabled="busy || !ready"
      @click="emit('status', 'publish')">
      {{ i18n.t(publishLabel) }}
    </Button>
    <ConfirmAction v-if="withdrawal && publishedRevision !== null" :title="i18n.t(withdrawal.label)" :target="withdrawal.target"
      :description="i18n.t(withdrawal.description)" :confirm-label="i18n.t(withdrawal.label)" :destructive="withdrawal.destructive"
      :busy="busy" :error="error" @confirm="done => emit('status', 'withdraw', done)">
      <Button type="button" variant="ghost" size="sm" :disabled="busy || withdrawDisabled">{{ i18n.t(withdrawal.label) }}</Button>
    </ConfirmAction>
    <p v-if="publishBlocker" class="text-xs text-muted-foreground">{{ i18n.t(publishBlocker) }}</p>
  </div>
</template>
