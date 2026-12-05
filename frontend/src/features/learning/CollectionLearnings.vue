<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { Plus } from '@lucide/vue'
import type { ManagedLearning } from '@testready/shared'
import { editorRoute } from './routes'
import { authoring } from './authoring/api'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import NewLearningDialog from './NewLearningDialog.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/ui/components/item'
import { Spinner } from '@/ui/components/spinner'

const props = defineProps<{ collection: { id: string; title: string }; canWrite: boolean }>()
const i18n = useI18nStore()
const learnings = shallowRef<ManagedLearning[]>()
const creating = ref(false)
const { busy, message, run } = useRequestTask()

function load() {
  return run(async signal => {
    const result = await authoring.collectionLearnings(props.collection.id, signal)
    if (!signal.aborted) learnings.value = result.learnings
  })
}

onMounted(load)
</script>

<template>
  <section class="grid gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningPlural') }}</h2>
      <Button v-if="canWrite" size="sm" @click="creating = true"><Plus aria-hidden="true" />{{ i18n.t('learningNew') }}</Button>
    </div>
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
      <Button variant="outline" size="sm" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <p v-else-if="busy" class="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />{{ i18n.t('learningLoading') }}</p>
    <p v-else-if="!learnings?.length" class="text-sm text-muted-foreground">{{ i18n.t('learningNoStaffLearnings') }}</p>
    <ItemGroup v-if="learnings?.length" class="divide-y rounded-lg border">
      <Item v-for="entry in learnings" :key="entry.id" as-child>
        <RouterLink :to="editorRoute(entry.id, true)">
          <ItemContent><ItemTitle class="wrap-anywhere" v-bind="i18n.content">{{ entry.title }}</ItemTitle></ItemContent>
          <PublicationBadge :revision="entry.revision" :published-revision="entry.publishedRevision" />
        </RouterLink>
      </Item>
    </ItemGroup>
    <NewLearningDialog v-if="canWrite" v-model:open="creating" :collections="[collection]" :owned="false" />
  </section>
</template>
