<script setup lang="ts">
import { computed } from 'vue'
import { settingsPermissions, type SettingsSection } from '@testready/shared'
import { useRoleNames } from '@/app/access/accessWords'
import { useOrganization } from '@/app/access/organization'
import ReadState from '@/app/requests/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ListDetail from '@/ui/lists/ListDetail.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import RowList from '@/ui/lists/RowList.vue'
import { sections } from './sections'
import { useRoles, useSettings } from './useSettings'

/** How the organization is set up: each section the person may change with how it stands now, and the one open beside them. */
const props = defineProps<{ section?: string }>()
const i18n = useI18nStore()
const organization = useOrganization()
const { nameOf: roleName } = useRoleNames()
const settings = useSettings()
const { value: roles } = useRoles()

const mine = computed(() => (Object.keys(sections) as SettingsSection[]).filter(name => organization.may(settingsPermissions[name])))
const open = computed(() => mine.value.find(name => name === props.section))
/** A section's words for its own value: the two are of one kind, which a loop over all sections cannot say. */
const now = <S extends SettingsSection>(name: S) => sections[name].now(settings.value.value![name], { i18n, roleName, roles: roles.value })
</script>

<template>
  <PageFrame :title="i18n.t('navOrganizationSettings')" :description="i18n.t('settingsIntro')" :covered="!!open">
    <ReadState v-slot="{ value }" :value="settings.value.value" :message="settings.message.value" :busy="settings.busy.value" @retry="settings.retry()">
      <ListDetail :open="!!open" :label="open ? i18n.t(sections[open].title) : ''">
        <RowList>
          <li v-for="name in mine" :key="name">
            <ListRow :to="{ name: 'organization-settings', params: { section: name } }" :current="name === open">
              <template #media><component :is="sections[name].icon" class="size-5 shrink-0" aria-hidden="true" /></template>
              {{ i18n.t(sections[name].title) }}
              <template #detail>{{ now(name) }}</template>
            </ListRow>
          </li>
        </RowList>
        <template #detail>
          <div v-if="open" class="grid gap-6">
            <BackLink class="lg:hidden" :to="{ name: 'organization-settings', params: { section: '' } }" :label="i18n.t('navOrganizationSettings')" />
            <h2 class="text-xl font-semibold">{{ i18n.t(sections[open].title) }}</h2>
            <component :is="sections[open].editor" :key="open" :saved="value[open]" />
          </div>
        </template>
      </ListDetail>
    </ReadState>
  </PageFrame>
</template>
