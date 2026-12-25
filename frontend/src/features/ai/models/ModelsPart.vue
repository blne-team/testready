<script setup lang="ts">
import { computed } from 'vue'
import { Plus } from '@lucide/vue'
import type { AiConfiguration } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import ConnectModelDialog from './ConnectModelDialog.vue'
import ModelEditor from './ModelEditor.vue'
import { providerName } from '../names'

/** The models the organization has connected, and the one that is open. */
const props = defineProps<{ ai: AiConfiguration; item?: string }>()
const i18n = useI18nStore()
const organization = useOrganization()
const to = (item = '') => ({ name: 'ai', params: { section: 'models', item } })
const model = computed(() => props.ai.profiles.find(entry => entry.id === props.item))
</script>

<template>
  <div v-if="item" class="grid gap-5">
    <BackLink :to="to()" :label="i18n.t('managerAiModels')" />
    <ModelEditor v-if="model" :key="model.id" :ai="ai" :model="model" />
    <WorkspaceNotice v-else :text="i18n.t('workspaceAiProfileMissing')" />
  </div>
  <div v-else class="grid gap-4">
    <RowList v-if="ai.profiles.length">
      <li v-for="entry in ai.profiles" :key="entry.id">
        <ListRow :to="to(entry.id)">
          <bdi>{{ entry.name }}</bdi>
          <template #detail>{{ providerName(i18n, entry.provider) }} · <bdi dir="ltr">{{ entry.model }}</bdi></template>
          <template #end>
            <Badge v-if="entry.id === ai.defaultProfileId" :variant="ai.available ? 'default' : 'destructive'">{{ i18n.t(ai.available ? 'aiEveryone' : 'workspaceAiDefaultUnavailable') }}</Badge>
            <Badge v-if="entry.groups" variant="secondary">{{ i18n.t('aiGroupCount', { n: i18n.n(entry.groups) }, entry.groups) }}</Badge>
          </template>
        </ListRow>
      </li>
    </RowList>
    <p v-else class="text-sm text-muted-foreground">{{ i18n.t('aiNoModelMeans') }}</p>
    <ConnectModelDialog v-if="organization.may('ai.config.write')" :ai="ai">
      <Button type="button" :variant="ai.profiles.length ? 'outline' : 'default'" class="justify-self-start"><Plus aria-hidden="true" />{{ i18n.t('aiConnect') }}</Button>
    </ConnectModelDialog>
  </div>
</template>
