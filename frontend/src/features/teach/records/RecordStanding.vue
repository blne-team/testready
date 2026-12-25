<script setup lang="ts">
import type { Authoring } from '@testready/shared'
import ChangedBy from '@/app/content/ChangedBy.vue'
import ProblemList from '@/app/forms/ProblemList.vue'
import RetryNotice from '@/app/requests/RetryNotice.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import type { useRead } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import type { useActs } from './useRecord'

/**
 * Where a record stands with its learners, what is in it (default slot) and who changed it last; then what came of publishing
 * it, and of reading it again (`read`). With unsaved edits (`dirty`) it says why publishing waits.
 */
const props = defineProps<{ record: Authoring; dirty: boolean; doing: ReturnType<typeof useActs>; read: Pick<ReturnType<typeof useRead>, 'message' | 'busy' | 'retry'> }>()
const i18n = useI18nStore()
const { problems, moved } = props.doing
const { message, busy, retry } = props.read
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
    <StateBadge :state="record.state" />
    <slot />
    <ChangedBy v-if="record.changed" :changed="record.changed" />
    <span v-if="dirty && record.can.includes('content.publish')" class="text-foreground" role="status">{{ i18n.t('examSaveBeforePublishing') }}</span>
  </div>
  <RetryNotice v-if="message" :message="message" :busy="busy" @retry="retry()" />
  <ProblemList v-if="problems.length" :problems="problems" />
  <WorkspaceNotice v-if="moved" :text="i18n.t('teachMovedOn')" />
</template>
