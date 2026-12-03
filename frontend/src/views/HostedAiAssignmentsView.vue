<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { canWriteHostedAiConfig, type HostedAccount, type HostedAiGroupRouteInput } from '@exameow/shared'
import { manager } from '@/api/manager'
import { useHostedAiSettings } from '@/composables/useHostedAiSettings'
import { useI18nStore } from '@/stores/i18n'
import AiDefaultSummary from '@/components/manager/AiDefaultSummary.vue'
import AiGroupAssignments from '@/components/manager/AiGroupAssignments.vue'
import WorkspaceHeading from '@/components/workspace/WorkspaceHeading.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { aiSettingsRoute } from '@/config/navigation'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { snapshot, busy, message, load, run } = useHostedAiSettings(() => emit('denied'))
const canEdit = computed(() => canWriteHostedAiConfig(props.account))
const groupId = computed(() => typeof route.query.group === 'string' ? route.query.group : undefined)
const suggestedProfile = computed(() => typeof route.query.profile === 'string' ? route.query.profile : undefined)

function save(groupId: string, input: HostedAiGroupRouteInput) {
  if (!canEdit.value || message.value === 'managerConflict') return
  return run(async signal => {
    const result = await manager(signal).assignAiProfile(groupId, input)
    if (!signal.aborted) snapshot.value = result
  }, 'workspaceAiRouteSaved', 'workspaceAiSaveError')
}
</script>

<template>
  <section class="hosted-ai-page">
    <WorkspaceHeading :title="i18n.t('workspaceAiGroupRoutes')" :description="i18n.t('workspaceAiGroupRouteIntro')">
      <RouterLink class="btn-outlined" :to="aiSettingsRoute">{{ i18n.t('workspaceAiProfiles') }}</RouterLink>
    </WorkspaceHeading>
    <p v-if="!snapshot && busy" class="workspace-hint" role="status">{{ i18n.t('workspaceAiLoading') }}</p>
    <WorkspaceNotice v-if="!snapshot && message" tone="error" :text="i18n.t(message)">
      <button class="btn-outlined" type="button" @click="load">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
    <div v-if="snapshot" class="ai-page-stack">
      <AiDefaultSummary :snapshot="snapshot" />
      <AiGroupAssignments :snapshot="snapshot" :group-id="groupId" :suggested-profile="suggestedProfile" :can-edit="canEdit"
        :busy="busy" :message="message" @save="save" @reload="load"
        @clear-message="message = message === 'managerConflict' ? message : null" />
    </div>
  </section>
</template>

<style src="@/assets/hosted-ai.css"></style>
