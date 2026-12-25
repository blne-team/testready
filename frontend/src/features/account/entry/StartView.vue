<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronRight } from '@lucide/vue'
import { useOrganization } from '@/app/access/organization'
import { useSession } from '@/app/access/session'
import SignInPrompt from '@/app/sign-in/SignInPrompt.vue'
import { useRequestTask } from '@/app/requests/useRequestTask'
import ReadState from '@/app/requests/ReadState.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

/** The site's front door: signing in, then the organization the person belongs to, or which of them to open. */
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const { close } = useOrganization()
const { message, run } = useRequestTask()
const load = () => run(async () => { await session.read() }, 'workspaceSessionError')
onMounted(() => {
  close()
  void load()
})

const open = computed(() => session.memberships.filter(({ status }) => status === 'active'))
watch(() => session.account && open.value, organizations => {
  if (organizations && organizations.length === 1 && session.memberships.length === 1) void router.replace({ name: 'home', params: { organization: organizations[0]!.organization.slug } })
}, { immediate: true })
</script>

<template>
  <PageFrame width="narrow" :title="session.account ? i18n.t('organizationsYours') : undefined">
    <ReadState :value="session.account" :message="message" :loading="i18n.t('workspaceCheckingSession')" @retry="load">
      <p v-if="!session.memberships.length" class="text-muted-foreground">{{ i18n.t('organizationsNone') }}</p>
      <RowList v-else>
        <li v-for="{ organization, status } in session.memberships" :key="organization.id">
          <ListRow :to="{ name: 'home', params: { organization: organization.slug } }">
            <bdi>{{ organization.name }}</bdi>
            <template #end>
              <Badge v-if="status === 'suspended'" variant="outline">{{ i18n.t('organizationSuspendedBadge') }}</Badge>
              <ChevronRight class="size-5 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            </template>
          </ListRow>
        </li>
      </RowList>
    </ReadState>
    <SignInPrompt v-if="session.account === null" prompt="startIntro" />
  </PageFrame>
</template>
