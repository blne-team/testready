<script setup lang="ts">
import { computed } from 'vue'
import { useOrganization } from '@/app/access/organization'
import ReadState from '@/app/requests/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ListDetail from '@/ui/lists/ListDetail.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import ConnectModelDialog from './models/ConnectModelDialog.vue'
import { parts, type PartName } from './parts'
import { useAi } from './useAi'

/** What the organization's AI runs on: each part with how it stands now, and the one open beside them. */
const props = defineProps<{ section?: string; item?: string }>()
const i18n = useI18nStore()
const organization = useOrganization()
const ai = useAi()
const names = Object.keys(parts) as PartName[]
const open = computed(() => names.find(name => name === props.section))
const to = (section = '') => ({ name: 'ai', params: { section, item: '' } })
</script>

<template>
  <PageFrame :title="i18n.t('aiTitle')" :description="i18n.t('aiIntro')" :covered="!!open">
    <ReadState v-slot="{ value }" :value="ai.value.value" :message="ai.message.value" :busy="ai.busy.value" @retry="ai.retry()">
      <WorkspaceNotice v-if="!value.available && !open" :text="i18n.t(value.defaultProfileId ? 'aiModelFails' : 'aiNoModelMeans')">
        <ConnectModelDialog v-if="!value.defaultProfileId && organization.may('ai.config.write')" :ai="value"><Button type="button">{{ i18n.t('aiConnect') }}</Button></ConnectModelDialog>
      </WorkspaceNotice>
      <ListDetail :open="!!open" :label="open ? i18n.t(parts[open].title) : ''">
        <RowList>
          <li v-for="name in names" :key="name">
            <ListRow :to="to(name)" :current="name === open">
              <template #media><component :is="parts[name].icon" class="size-5 shrink-0" aria-hidden="true" /></template>
              {{ i18n.t(parts[name].title) }}
              <template #detail><span class="line-clamp-2"><bdi>{{ parts[name].now(value, i18n) }}</bdi></span></template>
            </ListRow>
          </li>
        </RowList>
        <template #detail>
          <div v-if="open" class="grid gap-6">
            <BackLink v-if="!item" class="lg:hidden" :to="to()" :label="i18n.t('aiTitle')" />
            <h2 v-if="!item" class="text-xl font-semibold">{{ i18n.t(parts[open].title) }}</h2>
            <component :is="parts[open].editor" :key="open" :ai="value" :item="item || undefined" />
          </div>
        </template>
      </ListDetail>
    </ReadState>
  </PageFrame>
</template>
