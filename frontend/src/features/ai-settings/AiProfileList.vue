<script setup lang="ts">
import { Plus } from '@lucide/vue'
import { aiEndpointLabel, hostedAiProviders, type HostedAiSettingsView } from '@testready/shared'
import { aiSettingsRoute } from '@/app/navigation'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/ui/components/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import AiDefaultSummary from './AiDefaultSummary.vue'

defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const i18n = useI18nStore()
const connection = (profile: HostedAiSettingsView['profiles'][number]) =>
  profile.endpoint ? aiEndpointLabel(profile.endpoint) : hostedAiProviders[profile.provider].name
</script>

<template>
  <div class="grid gap-6">
    <AiDefaultSummary :snapshot="snapshot" />
    <Card>
      <CardHeader>
        <CardTitle id="ai-profile-list-title">{{ i18n.t('workspaceAiProfiles') }}</CardTitle>
        <CardAction v-if="canEdit">
          <Button as-child>
            <RouterLink :to="{ ...aiSettingsRoute, query: { profile: 'new' } }">
              <Plus aria-hidden="true" />{{ i18n.t('workspaceAiNewProfile') }}
            </RouterLink>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <Table v-if="snapshot.profiles.length" aria-labelledby="ai-profile-list-title">
          <TableHeader>
            <TableRow>
              <TableHead>{{ i18n.t('workspaceAiProfileName') }}</TableHead>
              <TableHead>{{ i18n.t('configSectionModel') }}</TableHead>
              <TableHead>{{ i18n.t('workspaceAiUsage') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="profile in snapshot.profiles" :key="profile.id">
              <TableCell class="font-medium">
                <RouterLink class="underline-offset-4 hover:underline" :to="{ ...aiSettingsRoute, query: { profile: profile.id } }">{{ profile.name }}</RouterLink>
              </TableCell>
              <TableCell>
                <div>{{ profile.model }}</div>
                <div class="text-xs text-muted-foreground">{{ connection(profile) }}</div>
              </TableCell>
              <TableCell class="space-x-1">
                <Badge v-if="profile.id === snapshot.defaultProfileId">{{ i18n.t('workspaceAiSiteDefault') }}</Badge>
                <Badge v-if="profile.assigned" variant="secondary">{{ i18n.t('workspaceAiUsedByGroups') }}</Badge>
                <span v-if="profile.id !== snapshot.defaultProfileId && !profile.assigned" class="text-muted-foreground">{{ i18n.t('workspaceAiUnassigned') }}</span>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <Empty v-else>
          <EmptyHeader>
            <EmptyDescription>{{ i18n.t(canEdit ? 'workspaceAiProfilesEmpty' : 'workspaceAiNoProfiles') }}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  </div>
</template>
