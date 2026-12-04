<script setup lang="ts">
import { computed } from 'vue'
import type { HostedAiSettingsView } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'

const props = defineProps<{ snapshot: HostedAiSettingsView }>()
const i18n = useI18nStore()
const profile = computed(() => props.snapshot.profiles.find(item => item.id === props.snapshot.defaultProfileId))
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ i18n.t('workspaceAiSiteDefault') }}</CardTitle>
      <CardDescription>{{ i18n.t('workspaceAiMakeDefaultHint') }}</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span class="font-medium">{{ profile?.name ?? i18n.t(snapshot.available ? 'workspaceAiDeploymentDefault' : 'workspaceAiNoDefault') }}</span>
      <span v-if="profile || snapshot.available" class="text-sm text-muted-foreground">{{ snapshot.settings.model }}</span>
      <Badge v-if="profile && !snapshot.available" variant="destructive">{{ i18n.t('workspaceAiDefaultUnavailable') }}</Badge>
    </CardContent>
  </Card>
</template>
