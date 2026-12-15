<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus } from '@lucide/vue'
import type { LearningHome, LearningSummary } from '@testready/shared'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { tutorConversations } from '@/tutor/conversations'
import NewLearningDialog from './NewLearningDialog.vue'
import { Button } from '@/ui/components/button'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import ConversationList from '../conversations/ConversationList.vue'
import { learning } from '../api'
import { overviewRoute } from '../routes'
import { useLearningResource } from '../useLearningResource'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ home: LearningHome }>()
const i18n = useI18nStore()
const creating = ref(false)
/** The learnings and collections listed so far, from the home's first pages and those loaded after them. */
const task = useRequestTask()
const { busy: loadingMore, message: moreMessage } = task
const learningList = usePagedList('learnings', learning.learnings, { task, first: props.home })
const collectionList = usePagedList('collections', learning.collections,
  { task, first: { collections: props.home.collections, nextCursor: props.home.nextCollectionsCursor } })
const learnings = computed(() => learningList.rows.value ?? [])
const collections = computed(() => collectionList.rows.value ?? [])
const { cursor: learningsCursor, more: moreLearnings } = learningList
const { cursor: collectionsCursor, more: moreCollections } = collectionList
watch(() => props.home, home => {
  learningList.show(home)
  collectionList.show({ collections: home.collections, nextCursor: home.nextCollectionsCursor })
})
/** The learner's latest learning conversations, through the tutor's own list, each named by its learning and place. */
const recent = useLearningResource(signal => tutorConversations.recent('learning', signal), 'tutorConversationLoadError')
const conversationLabels = computed(() => new Map(recent.data.value?.conversations.map(({ id, context }) => [
  id, context.kind === 'learning' ? [context.learning, context.lecture ?? context.board].filter(Boolean).join(' · ') : '',
])))
const groups = computed(() => {
  const byCollection = new Map<string, { title: string; entries: LearningSummary[] }>()
  for (const entry of learnings.value.filter(item => !item.owned)) {
    const group = byCollection.get(entry.collectionId) ?? { title: entry.collectionTitle, entries: [] }
    group.entries.push(entry)
    byCollection.set(entry.collectionId, group)
  }
  const own = learnings.value.filter(entry => entry.owned)
  return [...byCollection.values(), ...(own.length ? [{ title: i18n.t('learningYours'), entries: own }] : [])]
})
</script>

<template>
  <div class="grid gap-7">
    <h1 class="text-3xl font-semibold tracking-tight">{{ i18n.t('learningTitle') }}</h1>
    <div class="grid items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
      <div class="grid min-w-0 gap-7">
        <p v-if="!groups.length" class="text-muted-foreground">{{ i18n.t('learningEmptyLibrary') }}</p>
        <section v-for="group in groups" :key="group.entries[0]?.id" class="grid gap-2">
          <h2 class="text-lg font-semibold" v-bind="group.entries[0]?.owned ? {} : i18n.content">{{ group.title }}</h2>
          <ItemGroup class="divide-y rounded-lg border">
            <Item v-for="entry in group.entries" :key="entry.id" as-child>
              <RouterLink :to="overviewRoute(entry.id)">
                <domain.learning class="size-5 shrink-0 text-primary" aria-hidden="true" />
                <ItemContent class="min-w-0" v-bind="i18n.content">
                  <ItemTitle class="wrap-anywhere">{{ entry.title }}</ItemTitle>
                  <ItemDescription v-if="entry.description">{{ entry.description }}</ItemDescription>
                </ItemContent>
              </RouterLink>
            </Item>
          </ItemGroup>
        </section>
        <Button v-if="learningsCursor" variant="outline" class="justify-self-start pointer-coarse:h-11" :disabled="loadingMore" @click="moreLearnings">
          {{ i18n.t('savedMore') }}
        </Button>
        <p v-if="moreMessage" class="text-sm text-destructive" role="alert">{{ i18n.t(moreMessage) }}</p>
        <Button v-if="collections.length" variant="outline" class="justify-self-start pointer-coarse:h-11" @click="creating = true">
          <Plus aria-hidden="true" />{{ i18n.t('learningCreateOwn') }}
        </Button>
      </div>
      <section class="grid min-w-0 gap-2">
        <h2 class="text-lg font-semibold">{{ i18n.t('learningRecentChats') }}</h2>
        <ConversationList v-if="recent.data.value" :conversations="recent.data.value.conversations" :describe="conversation => conversationLabels.get(conversation.id)" />
        <p v-else-if="recent.message.value" class="text-sm text-destructive" role="alert">{{ i18n.t(recent.message.value) }}</p>
      </section>
    </div>
    <NewLearningDialog v-if="collections.length" v-model:open="creating" :collections="collections" owned :has-more="!!collectionsCursor"
      :loading-more="loadingMore" @more="moreCollections" />
  </div>
</template>
