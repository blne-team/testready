<script setup lang="ts">
import { PlusIcon } from '@heroicons/vue/24/outline'
import type { HostedAiSettingsView } from '@exameow/shared'
import { aiSettingsRoute } from '@/config/navigation'
import { useI18nStore } from '@/stores/i18n'
import AiDefaultSummary from './AiDefaultSummary.vue'

defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const i18n = useI18nStore()

function providerLabel(endpoint: string | null) {
  return endpoint ? endpoint.replace(/^https:\/\//, '').split('/')[0] : 'Cloudflare Workers AI'
}
</script>

<template>
  <section class="ai-page-stack">
    <AiDefaultSummary :snapshot="snapshot" />
    <section aria-labelledby="ai-profile-list-title">
      <div class="ai-section-heading">
        <h2 id="ai-profile-list-title" class="workspace-panel-title">{{ i18n.t('workspaceAiProfiles') }}</h2>
        <RouterLink v-if="canEdit" class="btn-filled" :to="{ ...aiSettingsRoute, query: { profile: 'new' } }">
          <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('workspaceAiNewProfile') }}
        </RouterLink>
      </div>
      <div v-if="snapshot.profiles.length" class="ai-table-frame">
        <table class="ai-table ai-profile-table" aria-labelledby="ai-profile-list-title">
          <thead>
            <tr>
              <th scope="col">{{ i18n.t('workspaceAiProfileName') }}</th>
              <th scope="col">{{ i18n.t('configSectionModel') }}</th>
              <th scope="col">{{ i18n.t('workspaceAiUsage') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="profile in snapshot.profiles" :key="profile.id">
              <th scope="row">
                <RouterLink class="ai-record-link" :to="{ ...aiSettingsRoute, query: { profile: profile.id } }">{{ profile.name }}</RouterLink>
              </th>
              <td>
                <span>{{ profile.model }}</span>
                <span class="workspace-hint block">{{ providerLabel(profile.endpoint) }}</span>
              </td>
              <td>
                <span v-if="profile.id === snapshot.defaultProfileId" class="ai-status ai-status--default">{{ i18n.t('workspaceAiSiteDefault') }}</span>
                <span v-if="profile.assigned" class="ai-status">{{ i18n.t('workspaceAiUsedByGroups') }}</span>
                <span v-if="profile.id !== snapshot.defaultProfileId && !profile.assigned" class="workspace-hint">{{ i18n.t('workspaceAiUnassigned') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="ai-empty">{{ i18n.t(canEdit ? 'workspaceAiProfilesEmpty' : 'workspaceAiNoProfiles') }}</p>
    </section>
  </section>
</template>
