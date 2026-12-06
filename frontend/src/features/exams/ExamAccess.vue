<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { canLearn } from '@testready/shared'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'

const route = useRoute()
const session = useHostedSession()
const i18n = useI18nStore()
const { busy, run, message } = useRequestTask()
const load = () => run(async () => { await session.read() }, 'workspaceSessionError')
onMounted(load)
</script>

<template>
  <RouterView v-if="session.account && canLearn(session.account, 'practice.read')" :key="`${session.grantsKey}:${route.path}`" />
  <section v-else class="mx-auto grid w-full max-w-5xl gap-5" :class="{ 'px-4 py-6 sm:px-6': route.name === 'exam-attempt' }">
    <PageHeader :title="i18n.t('navExams')" />
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
      <Button variant="outline" size="sm" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <p v-else-if="session.account === undefined" class="flex items-center gap-2 text-muted-foreground" role="status">
      <Spinner aria-hidden="true" />{{ i18n.t('savedLoading') }}
    </p>
    <SignInPrompt v-else-if="session.account === null" prompt="examSignIn" />
    <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')" />
  </section>
</template>
