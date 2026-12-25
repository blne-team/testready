<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { Plus } from '@lucide/vue'
import type { Role } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import ReadState from '@/app/ReadState.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import ListDetail from '@/ui/ListDetail.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { peopleApi } from './api'
import RoleEditor from './RoleEditor.vue'
import { useRoleNames } from '@/app/accessWords'

/** The roles there are, the organization's own first, and the one open beside them. `new` starts one, from the role `from` names. */
const props = defineProps<{ roleId?: string; from?: string }>()
const i18n = useI18nStore()
const { roleName } = useRoleNames()
const canManage = useOrganization().may('roles.manage')
const roles = shallowRef<Role[]>()
const { message, run } = useRequestTask()
const load = () => run(async signal => {
  const { items } = await peopleApi.roles(signal)
  if (!signal.aborted) roles.value = items
}, 'requestLoadFailed')
onMounted(load)

const sections = computed(() => [
  { title: 'rolesOwn', roles: roles.value?.filter(role => !role.builtIn) ?? [] },
  { title: 'rolesBuiltIn', roles: roles.value?.filter(role => role.builtIn) ?? [] },
] as const)
const find = (id?: string) => roles.value?.find(role => role.id === id)
const making = computed(() => props.roleId === 'new')
const open = computed(() => making.value ? undefined : find(props.roleId))
</script>

<template>
  <PageFrame :title="i18n.t('navRoles')" :description="i18n.t('rolesIntro')" :covered="!!roleId">
    <template #actions>
      <Button v-if="canManage" as-child><RouterLink :to="{ name: 'roles', params: { roleId: 'new' } }"><Plus aria-hidden="true" />{{ i18n.t('roleNew') }}</RouterLink></Button>
    </template>
    <ReadState :value="roles" :message="message" @retry="load"><ListDetail :open="!!roleId" :label="open ? roleName(open) : i18n.t('roleNew')">
      <div class="grid gap-8">
        <PageSection v-for="section in sections" :key="section.title" :title="i18n.t(section.title)">
          <p v-if="!section.roles.length" class="text-sm text-muted-foreground">{{ i18n.t('rolesOwnNone') }}</p>
          <RowList v-else>
            <li v-for="role in section.roles" :key="role.id">
              <ListRow :to="{ name: 'roles', params: { roleId: role.id } }" :current="role.id === roleId">
                <bdi>{{ roleName(role) }}</bdi>
                <template v-if="role.given" #end><span class="text-sm tabular-nums" :class="role.id === roleId ? '' : 'text-muted-foreground'">{{ i18n.t('roleGiven', role.given) }}</span></template>
              </ListRow>
            </li>
          </RowList>
        </PageSection>
      </div>
      <template #detail>
        <RoleEditor v-if="open || making" :key="`${roleId}:${from}:${open?.revision}`" :role="open" :from="find(from)" :can-manage="canManage" @changed="load" />
        <WorkspaceNotice v-else :text="i18n.t('roleUnavailable')"><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'roles' }">{{ i18n.t('navRoles') }}</RouterLink></Button></WorkspaceNotice>
      </template>
    </ListDetail></ReadState>
  </PageFrame>
</template>
