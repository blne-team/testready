<script setup lang="ts">
import { computed, ref } from 'vue'
import { canManage } from '@testready/shared'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { useAiSettings } from './useAiSettings'

const account = useSignedInAccount()
const i18n = useI18nStore()
const canEdit = computed(() => canManage(account.value, 'ai.config.write'))
const { snapshot, busy, message, load } = useAiSettings()

// Start the editor over only after an explicit reload succeeds. Ordinary saves keep the other media drafts.
const reloadCount = ref(0)
async function reload() {
  const previous = snapshot.value
  await load()
  if (snapshot.value !== previous) reloadCount.value++
}
</script>

<template>
  <section class="grid min-w-0 max-w-5xl gap-6">
    <LoadingState v-if="!snapshot && busy" :label="i18n.t('workspaceAiLoading')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <RouterView v-if="snapshot" v-slot="{ Component }">
      <component :is="Component" :key="reloadCount" :snapshot="snapshot" :can-edit="canEdit" @saved="snapshot = $event" @reload="reload" />
    </RouterView>
  </section>
</template>
