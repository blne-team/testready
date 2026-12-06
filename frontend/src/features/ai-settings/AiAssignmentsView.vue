<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { toast } from 'vue-sonner'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { canWriteHostedAiConfig, type HostedAiGroupRouteInput } from '@testready/shared'
import { aiApi } from './api'
import { useAiSettings } from './useAiSettings'
import { useI18nStore } from '@/i18n/store'
import AiDefaultSummary from './AiDefaultSummary.vue'
import AiGroupAssignments from './AiGroupAssignments.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { aiSettingsRoute } from '@/app/navigation'

const account = useSignedInAccount()
const i18n = useI18nStore()
const route = useRoute()
const { snapshot, busy, message, failure, load, run } = useAiSettings()
const canEdit = computed(() => canWriteHostedAiConfig(account.value))
const groupId = computed(() => typeof route.query.group === 'string' ? route.query.group : undefined)
const suggestedProfile = computed(() => typeof route.query.profile === 'string' ? route.query.profile : undefined)

function save(groupId: string, input: HostedAiGroupRouteInput) {
  if (!canEdit.value || failure.value?.status === 409) return
  return run(async signal => {
    const result = await aiApi(signal).assignProfile(groupId, input)
    if (signal.aborted) return
    snapshot.value = result
    toast.success(i18n.t('workspaceAiRouteSaved'))
  }, 'workspaceAiSaveError')
}
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('workspaceAiGroupRoutes')" :description="i18n.t('workspaceAiGroupRouteIntro')">
      <Button variant="outline" as-child>
        <RouterLink :to="aiSettingsRoute">{{ i18n.t('workspaceAiProfiles') }}</RouterLink>
      </Button>
    </PageHeader>
    <p v-if="!snapshot && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('workspaceAiLoading') }}</p>
    <WorkspaceNotice v-if="!snapshot && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <div v-if="snapshot" class="grid gap-6">
      <AiDefaultSummary :snapshot="snapshot" />
      <AiGroupAssignments :snapshot="snapshot" :group-id="groupId" :suggested-profile="suggestedProfile" :can-edit="canEdit"
        :busy="busy" :conflicted="failure?.status === 409" :can-reload="!failure || failure.status === 409 || failure.status >= 500" :message="message" @save="save" @reload="load"
        @clear-message="failure?.status !== 409 && (message = null)" />
    </div>
  </section>
</template>

