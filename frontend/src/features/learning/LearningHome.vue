<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus } from '@lucide/vue'
import type { LearningHome, LearningSummary } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import NewLearningDialog from './NewLearningDialog.vue'
import { Button } from '@/ui/components/button'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import ChatList from './ChatList.vue'
import { overviewRoute } from './routes'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ home: LearningHome }>()
const i18n = useI18nStore()
const creating = ref(false)
const chatLabels = computed(() => new Map(props.home.recentSessions.map(chat => [
  chat.id, [chat.learningTitle, chat.anchorTitle].filter(Boolean).join(' · '),
])))
const groups = computed(() => {
  const byCollection = new Map<string, { title: string; entries: LearningSummary[] }>()
  for (const entry of props.home.learnings.filter(item => !item.owned)) {
    const group = byCollection.get(entry.collectionId) ?? { title: entry.collectionTitle, entries: [] }
    group.entries.push(entry)
    byCollection.set(entry.collectionId, group)
  }
  const own = props.home.learnings.filter(entry => entry.owned)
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
        <Button v-if="home.collections.length" variant="outline" class="justify-self-start pointer-coarse:h-11" @click="creating = true">
          <Plus aria-hidden="true" />{{ i18n.t('learningCreateOwn') }}
        </Button>
      </div>
      <section class="grid min-w-0 gap-2">
        <h2 class="text-lg font-semibold">{{ i18n.t('learningRecentChats') }}</h2>
        <ChatList :chats="home.recentSessions" :more="false" :busy="false"
          :describe="chat => chatLabels.get(chat.id)" />
      </section>
    </div>
    <NewLearningDialog v-if="home.collections.length" v-model:open="creating" :collections="home.collections" owned />
  </div>
</template>
