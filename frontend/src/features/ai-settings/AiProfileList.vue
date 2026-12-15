<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, CircleOff, Plus } from '@lucide/vue'
import { hostedAiProviders, type HostedAiSettingsView } from '@testready/shared'
import { aiEndpointLabel } from './endpointLabel'
import { managerLinks } from '@/app/navigation'
import { useI18nStore } from '@/i18n/store'
import { domainIcons } from '@/ui/domainIcons'
import PageHeader from '@/ui/PageHeader.vue'
import { Alert, AlertDescription, AlertTitle } from '@/ui/components/alert'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import AiAddKeyDialog from './AiAddKeyDialog.vue'

const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const connection = (profile: HostedAiSettingsView['profiles'][number]) =>
  profile.endpoint ? aiEndpointLabel(profile.endpoint) : hostedAiProviders[profile.provider].name
const groupsOnly = computed(() => props.snapshot.profiles.some(profile => profile.assigned))
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('workspaceAiProfiles')" :description="snapshot.profiles.length ? i18n.t('workspaceAiMakeDefaultHint') : undefined">
      <Button v-if="canEdit && snapshot.profiles.length" as-child>
        <RouterLink :to="managerLinks.aiProfile('new')"><Plus aria-hidden="true" />{{ i18n.t('workspaceAiNewProfile') }}</RouterLink>
      </Button>
    </PageHeader>
    <Empty v-if="!snapshot.profiles.length" class="border border-solid bg-card">
      <EmptyHeader>
        <EmptyMedia variant="icon" class="bg-secondary text-secondary-foreground"><domainIcons.modelProfile aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('workspaceAiNoProfiles') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t(!canEdit ? 'workspaceAiOffForEveryone' : snapshot.credentials.length ? 'workspaceAiProfilesEmpty' : 'aiFirstKey') }}</EmptyDescription>
      </EmptyHeader>
      <template v-if="canEdit">
        <AiAddKeyDialog v-if="!snapshot.credentials.length" :snapshot="snapshot" @saved="emit('saved', $event)" @reload="emit('reload')" />
        <Button v-else as-child>
          <RouterLink :to="managerLinks.aiProfile('new')"><Plus aria-hidden="true" />{{ i18n.t('workspaceAiNewProfile') }}</RouterLink>
        </Button>
      </template>
    </Empty>
    <template v-else>
      <Alert v-if="!snapshot.defaultProfileId" role="status">
        <CircleOff aria-hidden="true" />
        <AlertTitle>{{ i18n.t(groupsOnly ? 'workspaceAiOffOutsideGroupsTitle' : 'workspaceAiOffTitle') }}</AlertTitle>
        <AlertDescription>{{ i18n.t(groupsOnly ? 'workspaceAiOffOutsideGroups' : 'workspaceAiOffForEveryone') }}</AlertDescription>
      </Alert>
      <ul class="@container divide-y border-y">
        <li v-for="profile in snapshot.profiles" :key="profile.id">
          <RouterLink :to="managerLinks.aiProfile(profile.id)"
            class="flex items-center gap-3 rounded-md px-2 py-4 text-sm hover:bg-muted focus-visible:outline-ring">
            <domainIcons.modelProfile class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div class="grid min-w-0 flex-1 items-center gap-2 wrap-anywhere @2xl:grid-cols-3">
              <bdi class="font-medium">{{ profile.name }}</bdi>
              <div>
                <bdi>{{ profile.model }}</bdi>
                <div class="text-muted-foreground">{{ connection(profile) }}</div>
              </div>
              <div class="flex flex-wrap gap-1">
                <template v-if="profile.id === snapshot.defaultProfileId">
                  <Badge>{{ i18n.t('workspaceAiSiteDefault') }}</Badge>
                  <Badge v-if="!snapshot.available" variant="destructive">{{ i18n.t('workspaceAiDefaultUnavailable') }}</Badge>
                </template>
                <Badge v-if="profile.assigned" variant="secondary">{{ i18n.t('workspaceAiUsedByGroups') }}</Badge>
                <span v-else-if="profile.id !== snapshot.defaultProfileId" class="text-muted-foreground">{{ i18n.t('workspaceAiUnassigned') }}</span>
              </div>
            </div>
            <ChevronRight class="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </template>
  </section>
</template>
