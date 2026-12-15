<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight, Search } from '@lucide/vue'
import { accountStatuses, canManage, peopleLimits, type AccountStatus, type HostedAccount, type LearnerGroup, type ManagedAccount, type ManagedCollection } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { managerLinks } from '@/app/navigation'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { Button } from '@/ui/components/button'
import { CardHeader } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import AccessDirectory from './AccessDirectory.vue'
import AccountAccessPanel from './AccountAccessPanel.vue'
import AccountBadges from './AccountBadges.vue'
import InviteDialog from './InviteDialog.vue'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[] }>()
const i18n = useI18nStore()
const statusLabels = { invited: 'managerInvited', active: 'managerActive', suspended: 'managerSuspended' } as const satisfies Record<AccountStatus, TextKey>
const isAccountStatus = (value: unknown): value is AccountStatus => accountStatuses.some(status => status === value)
const canInvite = computed(() => canManage(props.actor, 'accounts.invite'))
const route = useRoute()
const router = useRouter()
const task = useRequestTask()
const { busy, message, run } = task
const search = ref('')
/** The status the list shows; empty shows every account. */
const status = ref<AccountStatus | ''>('')
/** A search of the directory: its words and its status, empty for every status. */
interface DirectorySearch { query: string; status: AccountStatus | '' }
/** The search the next first page reads, and the one the listed accounts match. */
let wanted: DirectorySearch = { query: '', status: '' }
const listedSearch = ref<DirectorySearch>(wanted)
const directory = usePagedList('accounts', (from, signal) => {
  const { query, status: filter } = from === null ? wanted : listedSearch.value
  return managerApi.accounts(query, filter || undefined, from, signal)
}, { task, error: 'managerLoadAccountsError', onPage: (_page, appended) => { if (!appended) listedSearch.value = wanted } })
const accounts = computed(() => directory.rows.value ?? [])
const { cursor: next, more } = directory
const ready = computed(() => !!directory.rows.value)
const query = computed(() => listedSearch.value.query)
const listed = computed(() => listedSearch.value.status)
const updating = ref(false)
/** The account open beside the list, which its address names; it stays open while a search lists other accounts. */
const selectedId = computed(() => typeof route.params.accountId === 'string' ? route.params.accountId : '')
const opened = ref<ManagedAccount>()
const selected = computed(() => accounts.value.find(row => row.id === selectedId.value) ?? (opened.value?.id === selectedId.value ? opened.value : undefined))

function searchAccounts() {
  if (updating.value || busy.value) return
  wanted = { query: search.value.trim(), status: status.value }
  return directory.load()
}

/** The status filter's choice: one of the account statuses, or every account for the empty option. */
function filterBy(value: unknown) {
  status.value = isAccountStatus(value) ? value : ''
  return searchAccounts()
}

onMounted(directory.load)

/**
 * An account the address names that the loaded list lacks (a link to an account beyond the first page, or one opened
 * before a search that does not list it) is looked up by its exact ID, which the directory search matches.
 */
watch([selectedId, ready], () => {
  const id = selectedId.value
  if (!ready.value || !id || selected.value) return
  void run(async signal => {
    opened.value = (await managerApi.accounts(id, undefined, null, signal)).accounts.find(row => row.id === id)
  }, 'managerLoadAccountsError')
}, { immediate: true })

function updateAccount(updated: ManagedAccount) {
  directory.rows.value = accounts.value.map(row => row.id === updated.id ? updated : row)
  if (opened.value?.id === updated.id) opened.value = updated
}

function addAccount(account: ManagedAccount) {
  if (!listed.value || listed.value === account.status) directory.rows.value = [account, ...accounts.value]
  else opened.value = account
  void router.push(managerLinks.user(account.id))
}

function removeAccount(id: string) {
  directory.rows.value = accounts.value.filter(row => row.id !== id)
  opened.value = undefined
  void router.push(managerLinks.user())
}
</script>

<template>
  <PageHeader :title="i18n.t('managerUsers')" :description="i18n.t('workspaceAccountsIntro')">
    <InviteDialog v-if="canInvite" :actor="actor" :groups="groups" @invited="addAccount" />
  </PageHeader>
  <AccessDirectory :selection="selected?.id" :label="i18n.t('managerUsers')" :back-label="i18n.t('managerBackToUsers')"
    :back-to="managerLinks.user()">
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
        <LoadingState v-if="busy && !accounts.length" :label="i18n.t('managerLoadingAccounts')" />
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
          <Button v-if="!ready" variant="outline" size="sm" type="button" @click="searchAccounts">{{ i18n.t('commonRetry') }}</Button>
        </WorkspaceNotice>
        <Empty v-else-if="ready && !accounts.length" class="p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon"><domain.accounts aria-hidden="true" /></EmptyMedia>
            <EmptyTitle class="text-sm">{{ i18n.t(query || listed ? 'managerNoAccounts' : 'managerNoUsersYet') }}</EmptyTitle>
          </EmptyHeader>
        </Empty>
        <ItemGroup v-if="accounts.length">
          <Item v-for="row in accounts" :key="row.id" as-child size="sm" :variant="selectedId === row.id ? 'muted' : 'default'">
            <RouterLink :to="managerLinks.user(row.id)" :aria-current="selectedId === row.id ? 'true' : undefined">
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
