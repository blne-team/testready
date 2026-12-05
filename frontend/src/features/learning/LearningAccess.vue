<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { canLearn } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'

const route = useRoute()
const session = useHostedSession()
const i18n = useI18nStore()
const { run, message } = useRequestTask()
const canOpen = computed(() => session.account && canLearn(session.account, route.meta.authoring ? 'learning.create' : 'learning.read'))

function load() {
  return run(async () => { await session.read() }, undefined, 'workspaceSessionError')
}

onMounted(load)
</script>

<template>
  <RouterView v-if="canOpen" :key="`${session.grantsKey}:${route.params.learningId ?? ''}`" />
  <section v-else class="mx-auto grid w-full max-w-6xl justify-items-start gap-4 p-6">
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
      <Button variant="outline" size="sm" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <p v-else-if="session.account === undefined" class="flex items-center gap-2 text-muted-foreground" role="status"><Spinner />{{ i18n.t('learningLoading') }}</p>
    <SignInPrompt v-else-if="session.account === null" prompt="learningSignIn" />
    <WorkspaceNotice v-else :text="i18n.t('learningDenied')" />
  </section>
</template>
