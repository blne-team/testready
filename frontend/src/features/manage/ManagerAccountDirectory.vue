<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ChevronRight, Search } from '@lucide/vue'
import { accountStatuses, hasPermission, peopleLimits, type AccountStatus, type HostedAccount, type LearnerGroup, type ManagedAccount, type ManagedCollection } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { useRequestTask } from '@/app/useRequestTask'
import { Button } from '@/ui/components/button'
import { CardHeader } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Skeleton } from '@/ui/components/skeleton'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import AccessDirectory from './AccessDirectory.vue'
import AccountAccessPanel from './AccountAccessPanel.vue'
import AccountBadges from './AccountBadges.vue'
import InviteDialog from './InviteDialog.vue'
import { useManagerRoute } from './useManagerRoute'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[] }>()
const i18n = useI18nStore()
const statusLabels = { invited: 'managerInvited', active: 'managerActive', suspended: 'managerSuspended' } as const satisfies Record<AccountStatus, MessageKey>
const isAccountStatus = (value: unknown): value is AccountStatus => accountStatuses.some(status => status === value)
const canInvite = computed(() => hasPermission(props.actor, 'accounts.invite'))
const { param, open } = useManagerRoute()
const { busy, message, run } = useRequestTask()
const search = ref('')
const query = ref('')
/** The status the list shows; empty shows every account. `listed` is the one the loaded rows match. */
const status = ref<AccountStatus | ''>('')
const listed = ref<AccountStatus | ''>('')
const accounts = ref<ManagedAccount[]>([])
const next = ref<string | null>(null)
const ready = ref(false)
const updating = ref(false)
const selectedId = param('account')
const selected = computed(() => accounts.value.find(row => row.id === selectedId.value))

function searchAccounts() {
  if (updating.value) return
  return run(async signal => {
    const value = search.value.trim()
    const filter = status.value
    const result = await manager(signal).accounts(value, filter || undefined)
    accounts.value = result.accounts
    next.value = result.nextCursor
    query.value = value
    listed.value = filter
    ready.value = true
  }, 'managerLoadAccountsError')
}

/** The status filter's choice: one of the account statuses, or every account for the empty option. */
function filterBy(value: unknown) {
  status.value = isAccountStatus(value) ? value : ''
  return searchAccounts()
}

function more() {
  return run(async signal => {
    if (!next.value) return
    const result = await manager(signal).accounts(query.value, listed.value || undefined, next.value)
    accounts.value.push(...result.accounts)
    next.value = result.nextCursor
  }, 'managerLoadAccountsError')
}

/** A linked account outside the first page is looked up by its exact ID so the URL restores the selection. */
onMounted(() => run(async signal => {
  const result = await manager(signal).accounts('')
  accounts.value = result.accounts
  next.value = result.nextCursor
  ready.value = true
  const id = selectedId.value
  if (id && !result.accounts.some(row => row.id === id)) {
    const match = (await manager(signal).accounts(id)).accounts.find(row => row.id === id)
    if (match) accounts.value = [match, ...accounts.value]
  }
}, 'managerLoadAccountsError'))

function updateAccount(updated: ManagedAccount) {
  accounts.value = accounts.value.map(row => row.id === updated.id ? updated : row)
}

function addAccount(account: ManagedAccount) {
  if (!listed.value || listed.value === account.status) accounts.value = [account, ...accounts.value]
  void open({ account: account.id })
}

function removeAccount(id: string) {
  accounts.value = accounts.value.filter(row => row.id !== id)
  open({ account: undefined })
}
</script>

<template>
  <PageHeader :title="i18n.t('managerUsers')" :description="i18n.t('workspaceAccountsIntro')">
    <InviteDialog v-if="canInvite" :actor="actor" :groups="groups" @invited="addAccount" />
  </PageHeader>
  <AccessDirectory :selection="selected?.id" :label="i18n.t('managerUsers')" :back-label="i18n.t('managerBackToUsers')"
    :busy="busy || updating" @back="open({ account: undefined })">
    <template #directory>
      <CardHeader class="border-b py-4">
        <form role="search" class="grid gap-2" @submit.prevent="searchAccounts">
          <InputGroup>
            <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
            <InputGroupInput v-model="search" type="search" :maxlength="peopleLimits.accountSearch" :aria-label="i18n.t('managerSearchAccounts')"
              :placeholder="i18n.t('managerSearchAccounts')" />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="submit" :disabled="busy || updating">{{ i18n.t('managerSearchButton') }}</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <NativeSelect :model-value="status" :aria-label="i18n.t('managerStatusFilter')" :disabled="busy || updating" @update:model-value="filterBy">
            <NativeSelectOption value="">{{ i18n.t('managerStatusAll') }}</NativeSelectOption>
            <NativeSelectOption v-for="value in accountStatuses" :key="value" :value="value">{{ i18n.t(statusLabels[value]) }}</NativeSelectOption>
          </NativeSelect>
        </form>
      </CardHeader>
      <div class="grid gap-2 p-2" :aria-busy="busy">
        <div v-if="busy && !accounts.length" class="grid gap-2 p-2" role="status" :aria-label="i18n.t('managerLoadingAccounts')">
          <Skeleton v-for="index in 3" :key="index" class="h-12 w-full" />
        </div>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
          <Button v-if="!ready" variant="outline" size="sm" type="button" @click="searchAccounts">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
        <p v-else-if="ready && !accounts.length" class="px-2 py-3 text-sm text-muted-foreground">{{ i18n.t(query || listed ? 'managerNoAccounts' : 'managerNoUsersYet') }}</p>
        <ItemGroup v-if="accounts.length">
          <Item v-for="row in accounts" :key="row.id" as-child size="sm" :variant="selectedId === row.id ? 'muted' : 'default'">
            <RouterLink :to="{ query: { section: 'users', account: row.id } }" :aria-current="selectedId === row.id ? 'true' : undefined">
              <ItemMedia variant="icon"><domain.account aria-hidden="true" /></ItemMedia>
              <ItemContent class="min-w-0">
                <ItemTitle class="w-full truncate"><bdi>{{ row.name }}</bdi></ItemTitle>
                <ItemDescription v-if="row.email" class="w-full truncate"><bdi>{{ row.email }}</bdi></ItemDescription>
                <AccountBadges :role="row.role" :status="row.status" :link-expires-at="row.linkExpiresAt" :current="row.id === actor.id" compact />
              </ItemContent>
              <ItemActions><ChevronRight class="size-4 rtl:rotate-180" aria-hidden="true" /></ItemActions>
            </RouterLink>
          </Item>
        </ItemGroup>
        <Button v-if="next" variant="outline" type="button" class="w-full" :disabled="busy || updating" @click="more">{{ i18n.t('savedMore') }}</Button>
      </div>
    </template>
    <AccountAccessPanel v-if="selected" :key="selected.id" :row="selected" :actor="actor" :groups="groups" :collections="collections" :loading="busy"
      @change="updateAccount" @remove="removeAccount" @busy-change="updating = $event" />
    <Empty v-else class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><domain.account aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t(selectedId && ready ? 'managerAccountMissing' : 'managerPickUser') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t(selectedId && ready ? 'managerAccountMissingHint' : 'managerPickUserHint') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </AccessDirectory>
</template>
