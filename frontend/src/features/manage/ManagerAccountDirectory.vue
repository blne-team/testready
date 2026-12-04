<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ChevronRight, Search, UserRound } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/ui/components/input-group'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import type { HostedAccount, LearnerGroup, ManagedAccount, ManagedCollection } from '@testready/shared'
import { manager } from './api'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import AccessDirectory from './AccessDirectory.vue'
import AccountAccessPanel from './AccountAccessPanel.vue'
import AccountBadges from './AccountBadges.vue'

defineProps<{ actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[] }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const searchId = useId()
const search = ref('')
const query = ref('')
const accounts = ref<ManagedAccount[]>([])
const next = ref<string | null>(null)
const selectedId = ref('')
const ready = ref(false)
const updating = ref(false)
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
    if (!selected.value) selectedId.value = ''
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

function updateAccount(updated: ManagedAccount) {
  accounts.value = accounts.value.map(row => row.id === updated.id ? updated : row)
}

onMounted(searchAccounts)
</script>

<template>
  <AccessDirectory :selection="selected?.id" :label="i18n.t('managerUsers')" :back-label="i18n.t('managerBackToUsers')"
    :busy="busy || updating" @back="selectedId = ''">
    <template #directory>
      <CardHeader class="gap-3 border-b py-4">
        <CardTitle tabindex="-1">{{ i18n.t('managerUsers') }}</CardTitle>
        <form role="search" @submit.prevent="searchAccounts">
          <InputGroup>
            <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
            <InputGroupInput :id="searchId" v-model="search" type="search" maxlength="150" :aria-label="i18n.t('managerSearchAccounts')"
              :placeholder="i18n.t('managerSearchAccounts')" />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="submit" :disabled="busy || updating" :aria-label="i18n.t('managerSearch')">{{ i18n.t('managerSearchButton') }}</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
      </CardHeader>
      <div class="grid gap-2 p-2" :aria-busy="busy">
        <p v-if="busy" class="px-2 py-3 text-sm text-muted-foreground" role="status">{{ i18n.t('managerLoadingAccounts') }}</p>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'savedLoadError' ? 'managerLoadAccountsError' : message)">
          <Button v-if="!ready" variant="outline" size="sm" type="button" @click="searchAccounts">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
        <p v-else-if="ready && !accounts.length" class="px-2 py-3 text-sm text-muted-foreground">{{ i18n.t(query ? 'managerNoAccounts' : 'managerNoUsersYet') }}</p>
        <ItemGroup v-if="accounts.length">
          <Item v-for="row in accounts" :key="row.id" as-child size="sm" :variant="selectedId === row.id ? 'muted' : 'default'">
            <button type="button" :disabled="busy || updating" :aria-current="selectedId === row.id ? 'true' : undefined" @click="selectedId = row.id">
              <ItemMedia variant="icon"><UserRound aria-hidden="true" /></ItemMedia>
              <ItemContent class="min-w-0">
                <ItemTitle class="w-full truncate"><bdi>{{ row.email ?? row.id }}</bdi></ItemTitle>
                <AccountBadges :role="row.role" :disabled="row.disabled" :current="row.id === actor.id" compact />
              </ItemContent>
              <ItemActions><ChevronRight class="size-4 rtl:rotate-180" aria-hidden="true" /></ItemActions>
            </button>
          </Item>
        </ItemGroup>
        <Button v-if="next" variant="outline" type="button" class="w-full" :disabled="busy || updating" @click="more">{{ i18n.t('savedMore') }}</Button>
      </div>
    </template>
    <AccountAccessPanel v-if="selected" :key="selected.id" :row="selected" :actor="actor" :groups="groups" :collections="collections" :loading="busy"
      @change="updateAccount" @busy-change="updating = $event" @denied="emit('denied')" />
    <Empty v-else class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UserRound aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('managerPickUser') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t('managerPickUserHint') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </AccessDirectory>
</template>
