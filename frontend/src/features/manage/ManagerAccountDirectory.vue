<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ChevronRight, Search, UserRound } from '@lucide/vue'
import { peopleLimits, type HostedAccount, type LearnerGroup, type ManagedAccount, type ManagedCollection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useRequestTask } from '@/app/useRequestTask'
import { Button } from '@/ui/components/button'
import { CardHeader } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Skeleton } from '@/ui/components/skeleton'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import AccessDirectory from './AccessDirectory.vue'
import AccountAccessPanel from './AccountAccessPanel.vue'
import AccountBadges from './AccountBadges.vue'
import { useManagerRoute } from './useManagerRoute'

defineProps<{ actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[] }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { param, open } = useManagerRoute()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const search = ref('')
const query = ref('')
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
    const result = await manager(signal).accounts(value)
    accounts.value = result.accounts
    next.value = result.next
    query.value = value
    ready.value = true
  })
}

function more() {
  return run(async signal => {
    if (!next.value) return
    const result = await manager(signal).accounts(query.value, next.value)
    accounts.value.push(...result.accounts)
    next.value = result.next
  })
}

/** A linked account outside the first page is looked up by its exact ID so the URL restores the selection. */
onMounted(() => run(async signal => {
  const result = await manager(signal).accounts('')
  accounts.value = result.accounts
  next.value = result.next
  ready.value = true
  const id = selectedId.value
  if (id && !result.accounts.some(row => row.id === id)) {
    const match = (await manager(signal).accounts(id)).accounts.find(row => row.id === id)
    if (match) accounts.value = [match, ...accounts.value]
  }
}))

function updateAccount(updated: ManagedAccount) {
  accounts.value = accounts.value.map(row => row.id === updated.id ? updated : row)
}

function removeAccount(id: string) {
  accounts.value = accounts.value.filter(row => row.id !== id)
  open({ account: undefined })
}
</script>

<template>
  <WorkspaceHeading :title="i18n.t('managerUsers')" :description="i18n.t('workspaceAccountsIntro')" />
  <AccessDirectory :selection="selected?.id" :label="i18n.t('managerUsers')" :back-label="i18n.t('managerBackToUsers')"
    :busy="busy || updating" @back="open({ account: undefined })">
    <template #directory>
      <CardHeader class="border-b py-4">
        <form role="search" @submit.prevent="searchAccounts">
          <InputGroup>
            <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
            <InputGroupInput v-model="search" type="search" :maxlength="peopleLimits.accountSearch" :aria-label="i18n.t('managerSearchAccounts')"
              :placeholder="i18n.t('managerSearchAccounts')" />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="submit" :disabled="busy || updating">{{ i18n.t('managerSearchButton') }}</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
      </CardHeader>
      <div class="grid gap-2 p-2" :aria-busy="busy">
        <div v-if="busy && !accounts.length" class="grid gap-2 p-2" role="status" :aria-label="i18n.t('managerLoadingAccounts')">
          <Skeleton v-for="index in 3" :key="index" class="h-12 w-full" />
        </div>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'savedLoadError' ? 'managerLoadAccountsError' : message)">
          <Button v-if="!ready" variant="outline" size="sm" type="button" @click="searchAccounts">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
        <p v-else-if="ready && !accounts.length" class="px-2 py-3 text-sm text-muted-foreground">{{ i18n.t(query ? 'managerNoAccounts' : 'managerNoUsersYet') }}</p>
        <ItemGroup v-if="accounts.length">
          <Item v-for="row in accounts" :key="row.id" as-child size="sm" :variant="selectedId === row.id ? 'muted' : 'default'">
            <RouterLink :to="{ query: { section: 'users', account: row.id } }" :aria-current="selectedId === row.id ? 'true' : undefined">
              <ItemMedia variant="icon"><UserRound aria-hidden="true" /></ItemMedia>
              <ItemContent class="min-w-0">
                <ItemTitle class="w-full truncate"><bdi>{{ row.email ?? row.id }}</bdi></ItemTitle>
                <AccountBadges :role="row.role" :disabled="row.disabled" :current="row.id === actor.id" compact />
              </ItemContent>
              <ItemActions><ChevronRight class="size-4 rtl:rotate-180" aria-hidden="true" /></ItemActions>
            </RouterLink>
          </Item>
        </ItemGroup>
        <Button v-if="next" variant="outline" type="button" class="w-full" :disabled="busy || updating" @click="more">{{ i18n.t('savedMore') }}</Button>
      </div>
    </template>
    <AccountAccessPanel v-if="selected" :key="selected.id" :row="selected" :actor="actor" :groups="groups" :collections="collections" :loading="busy"
      @change="updateAccount" @remove="removeAccount" @busy-change="updating = $event" @denied="emit('denied')" />
    <Empty v-else class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UserRound aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t(selectedId && ready ? 'managerAccountMissing' : 'managerPickUser') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t(selectedId && ready ? 'managerAccountMissingHint' : 'managerPickUserHint') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </AccessDirectory>
</template>
