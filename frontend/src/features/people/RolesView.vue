<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { Plus } from '@lucide/vue'
import type { Role } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ListDetail from '@/ui/ListDetail.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { peopleApi } from './api'
import RoleEditor from './RoleEditor.vue'
import { useRoleNames } from './words'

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
  <div class="grid gap-6">
    <PageHeader :title="i18n.t('navRoles')" :description="i18n.t('rolesIntro')" :class="roleId && 'max-lg:hidden'">
      <Button v-if="canManage" as-child><RouterLink :to="{ name: 'roles', params: { roleId: 'new' } }"><Plus aria-hidden="true" />{{ i18n.t('roleNew') }}</RouterLink></Button>
    </PageHeader>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="!roles" />
    <ListDetail v-else :open="!!roleId" :label="open ? roleName(open) : i18n.t('roleNew')">
      <div class="grid gap-7">
        <section v-for="section in sections" :key="section.title" class="grid gap-2" :aria-labelledby="section.title">
          <h2 :id="section.title" class="font-semibold">{{ i18n.t(section.title) }}</h2>
          <p v-if="!section.roles.length" class="text-sm text-muted-foreground">{{ i18n.t('rolesOwnNone') }}</p>
          <ul v-else class="divide-y overflow-hidden rounded-xl border">
            <li v-for="role in section.roles" :key="role.id">
              <RouterLink :to="{ name: 'roles', params: { roleId: role.id } }" :aria-current="role.id === roleId ? 'true' : undefined"
                class="flex min-h-13 flex-wrap items-center justify-between gap-x-4 px-4 py-2.5 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:bg-secondary aria-[current=true]:text-secondary-foreground">
                <bdi class="font-medium wrap-anywhere">{{ roleName(role) }}</bdi>
                <span v-if="role.given" class="text-sm tabular-nums" :class="role.id === roleId ? '' : 'text-muted-foreground'">{{ i18n.t('roleGiven', role.given) }}</span>
              </RouterLink>
            </li>
          </ul>
        </section>
      </div>
      <template #detail>
        <RoleEditor v-if="open || making" :key="`${roleId}:${from}:${open?.revision}`" :role="open" :from="find(from)" :can-manage="canManage" @changed="load" />
        <WorkspaceNotice v-else :text="i18n.t('roleUnavailable')"><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'roles' }">{{ i18n.t('navRoles') }}</RouterLink></Button></WorkspaceNotice>
      </template>
    </ListDetail>
  </div>
</template>
