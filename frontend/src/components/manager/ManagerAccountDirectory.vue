<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ChevronRightIcon, MagnifyingGlassIcon, UserCircleIcon } from '@heroicons/vue/24/outline'
import type { HostedAccount, LearnerGroup, ManagedAccount, ManagedCollection } from '@exameow/shared'
import { manager } from '@/api/manager'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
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
      <div class="access-directory-header">
        <h2 tabindex="-1">{{ i18n.t('managerUsers') }}</h2>
        <form role="search" class="access-search" @submit.prevent="searchAccounts">
          <label :for="searchId">{{ i18n.t('managerSearchAccounts') }}</label>
          <div>
            <MagnifyingGlassIcon class="size-4" aria-hidden="true" />
            <input :id="searchId" v-model="search" class="input-outlined" type="search" maxlength="150" />
          </div>
          <button class="btn-outlined" type="submit" :disabled="busy || updating" :aria-label="i18n.t('managerSearch')">
            {{ i18n.t('managerSearchButton') }}
          </button>
        </form>
      </div>
      <div :aria-busy="busy">
        <p v-if="busy" class="access-directory-note workspace-hint" role="status">{{ i18n.t('managerLoadingAccounts') }}</p>
        <div v-if="message" class="access-directory-note">
          <WorkspaceNotice tone="error" :text="i18n.t(message === 'savedLoadError' ? 'managerLoadAccountsError' : message)">
            <button v-if="!ready" type="button" class="btn-outlined" @click="searchAccounts">{{ i18n.t('savedRetry') }}</button>
          </WorkspaceNotice>
        </div>
        <p v-else-if="ready && !accounts.length" class="access-directory-note workspace-hint">
          {{ i18n.t(query ? 'managerNoAccounts' : 'managerNoUsersYet') }}
        </p>
        <ul v-if="accounts.length" class="access-directory-list">
          <li v-for="row in accounts" :key="row.id">
            <button type="button" class="access-directory-row" :disabled="busy || updating" :aria-current="selectedId === row.id ? 'true' : undefined"
              @click="selectedId = row.id">
              <UserCircleIcon class="access-row-icon" aria-hidden="true" />
              <span class="access-row-text">
                <bdi class="access-row-name">{{ row.email ?? row.id }}</bdi>
                <AccountBadges :role="row.role" :disabled="row.disabled" :current="row.id === actor.id" compact />
              </span>
              <ChevronRightIcon class="access-chevron" aria-hidden="true" />
            </button>
          </li>
        </ul>
        <div v-if="next" class="access-directory-note">
          <button type="button" class="btn-outlined w-full" :disabled="busy || updating" @click="more">{{ i18n.t('savedMore') }}</button>
        </div>
      </div>
    </template>
    <AccountAccessPanel v-if="selected" :key="selected.id" :row="selected" :actor="actor" :groups="groups" :collections="collections" :loading="busy"
      @change="updateAccount" @busy-change="updating = $event" @denied="emit('denied')" />
    <div v-else class="access-empty-detail">
      <UserCircleIcon aria-hidden="true" />
      <h2>{{ i18n.t('managerPickUser') }}</h2>
      <p class="workspace-hint">{{ i18n.t('managerPickUserHint') }}</p>
    </div>
  </AccessDirectory>
</template>
