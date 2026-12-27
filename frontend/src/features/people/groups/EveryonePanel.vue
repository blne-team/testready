<script setup lang="ts">
import { useRead } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import ReadState from '@/app/requests/ReadState.vue'
import PageSection from '@/ui/page/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import { peopleApi } from '../api'
import GiveRoleDialog from '../roles/GiveRoleDialog.vue'
import HeldRoles from '../roles/HeldRoles.vue'

/** What everyone in the organization holds: the roles of a group that nobody is put in or taken out of. */
const i18n = useI18nStore()
const organization = useOrganization()
const { id, name } = organization.current!.organization
const { value: held, message, retry } = useRead(peopleApi.everyone)
</script>

<template>
  <div class="grid gap-6">
    <BackLink class="lg:hidden" :to="{ name: 'groups', params: { groupId: '' } }" :label="i18n.t('navGroups')" />
    <div class="grid gap-1">
      <h2 class="text-xl font-semibold">{{ i18n.t('everyone') }}</h2>
      <p class="max-w-prose text-sm text-muted-foreground">{{ i18n.t('everyoneIntro') }}</p>
    </div>
    <ReadState v-slot="{ value: first }" :value="held" :message="message" @retry="retry">
      <PageSection panel :title="i18n.t('groupRoles')">
        <template #actions><GiveRoleDialog v-if="organization.may('access.assign')" :to="{ id, kind: 'organization', name }" /></template>
        <HeldRoles :holder="id" :first="first" :list="peopleApi.everyoneAccess()" :empty="i18n.t('everyoneNone')" />
      </PageSection>
    </ReadState>
  </div>
</template>
