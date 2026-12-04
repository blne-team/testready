<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { canWriteHostedAiConfig, type HostedAccount, type HostedAiGroupRouteInput } from '@testready/shared'
import { aiApi } from './api'
import { useAiSettings } from './useAiSettings'
import { useI18nStore } from '@/i18n/store'
import AiDefaultSummary from './AiDefaultSummary.vue'
import AiGroupAssignments from './AiGroupAssignments.vue'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { aiSettingsRoute } from '@/app/navigation'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { snapshot, busy, message, load, run } = useAiSettings(() => emit('denied'))
const canEdit = computed(() => canWriteHostedAiConfig(props.account))
const groupId = computed(() => typeof route.query.group === 'string' ? route.query.group : undefined)
const suggestedProfile = computed(() => typeof route.query.profile === 'string' ? route.query.profile : undefined)

function save(groupId: string, input: HostedAiGroupRouteInput) {
  if (!canEdit.value || message.value === 'managerConflict') return
  return run(async signal => {
    const result = await aiApi(signal).assignProfile(groupId, input)
    if (!signal.aborted) snapshot.value = result
  }, 'workspaceAiRouteSaved', 'workspaceAiSaveError')
}
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <WorkspaceHeading :title="i18n.t('workspaceAiGroupRoutes')" :description="i18n.t('workspaceAiGroupRouteIntro')">
      <Button variant="outline" as-child>
        <RouterLink :to="aiSettingsRoute">{{ i18n.t('workspaceAiProfiles') }}</RouterLink>
      </Button>
    </WorkspaceHeading>
    <p v-if="!snapshot && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiLoading') }}</p>
    <WorkspaceNotice v-if="!snapshot && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <div v-if="snapshot" class="grid gap-6">
      <AiDefaultSummary :snapshot="snapshot" />
      <AiGroupAssignments :snapshot="snapshot" :group-id="groupId" :suggested-profile="suggestedProfile" :can-edit="canEdit"
        :busy="busy" :message="message" @save="save" @reload="load"
        @clear-message="message = message === 'managerConflict' ? message : null" />
    </div>
  </section>
</template>

