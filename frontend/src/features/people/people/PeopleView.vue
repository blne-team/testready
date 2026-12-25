<script setup lang="ts">
import { computed, ref } from 'vue'
import { membershipStatuses, peopleLimits, type MembershipStatus } from '@testready/shared'
import { refDebounced } from '@vueuse/core'
import { useList } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import PagedRows from '@/app/requests/PagedRows.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import ListDetail from '@/ui/lists/ListDetail.vue'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { Input } from '@/ui/components/input'
import { initials } from '@/ui/text/initials'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { peopleApi } from '../api'
import InviteDialog from './InviteDialog.vue'
import PersonPanel from './PersonPanel.vue'
import StatusBadge from './StatusBadge.vue'
import { statusWords } from '@/app/access/accessWords'

/** Everyone in the organization, found by name, email or status, with the person chosen beside the list. */
defineProps<{ memberId?: string }>()
const i18n = useI18nStore()
const organization = useOrganization()
const searchPauseMs = 250
const query = ref('')
const search = refDebounced(computed(() => query.value.trim()), searchPauseMs)
const status = ref<MembershipStatus | 'all'>('all')
const people = useList(() => peopleApi.members(search.value, status.value === 'all' ? null : status.value))
</script>

<template>
  <PageFrame :title="i18n.t('navPeople')" :description="i18n.t('peopleIntro')" :covered="!!memberId">
    <template #actions><InviteDialog v-if="organization.may('members.invite')" /></template>
    <ListDetail :open="!!memberId" :label="i18n.t('navPeople')">
      <div class="grid gap-3">
        <div class="flex flex-wrap items-center gap-3">
          <Input v-model="query" type="search" class="min-w-0 flex-1 basis-52" :maxlength="peopleLimits.accountSearch" :placeholder="i18n.t('peopleSearch')" :aria-label="i18n.t('peopleSearch')" />
          <ToggleGroup :model-value="status" type="single" variant="outline" class="max-w-full overflow-x-auto" :aria-label="i18n.t('managerStatusFilter')" @update:model-value="value => { if (value) status = value as typeof status }">
            <ToggleGroupItem value="all" class="px-3 pointer-coarse:h-11">{{ i18n.t('peopleAll') }}</ToggleGroupItem>
            <ToggleGroupItem v-for="each in membershipStatuses" :key="each" :value="each" class="px-3 pointer-coarse:h-11">{{ i18n.t(statusWords[each]) }}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <PagedRows v-slot="{ rows }" :list="people" :empty="{ title: 'peopleNone' }">
          <RowList>
            <li v-for="person in rows" :key="person.id">
              <ListRow :to="{ name: 'people', params: { memberId: person.id } }" :current="person.id === memberId">
                <template #media><Avatar class="size-9" aria-hidden="true"><AvatarFallback class="bg-muted text-sm font-semibold text-foreground">{{ initials(person.name, i18n.locale) }}</AvatarFallback></Avatar></template>
                <bdi>{{ person.name }}</bdi>
                <template v-if="person.email" #detail><bdi dir="ltr">{{ person.email }}</bdi></template>
                <template v-if="person.status !== 'active'" #end><StatusBadge :status="person.status" /></template>
              </ListRow>
            </li>
          </RowList>
        </PagedRows>
      </div>
      <template #detail><PersonPanel v-if="memberId" :key="memberId" :member-id="memberId" /></template>
    </ListDetail>
  </PageFrame>
</template>
