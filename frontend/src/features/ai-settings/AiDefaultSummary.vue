<script setup lang="ts">
import { computed } from 'vue'
import type { HostedAiSettingsView } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ snapshot: HostedAiSettingsView }>()
const i18n = useI18nStore()
const profile = computed(() => props.snapshot.profiles.find(item => item.id === props.snapshot.defaultProfileId))
</script>

<template>
  <div class="ai-default-summary">
    <div>
      <h2>{{ i18n.t('workspaceAiSiteDefault') }}</h2>
      <p class="workspace-hint">{{ i18n.t('workspaceAiMakeDefaultHint') }}</p>
    </div>
    <div class="ai-default-model">
      <strong>{{ profile?.name ?? i18n.t(snapshot.available ? 'workspaceAiDeploymentDefault' : 'workspaceAiNoDefault') }}</strong>
      <span v-if="profile || snapshot.available" class="workspace-hint">{{ snapshot.settings.model }}</span>
      <span v-if="profile && !snapshot.available" class="ai-unavailable">{{ i18n.t('workspaceAiDefaultUnavailable') }}</span>
    </div>
  </div>
</template>
