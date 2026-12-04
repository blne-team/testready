<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { BookOpen, Ellipsis, FileText, LayoutDashboard, Link2Off, ListChecks, Pencil, Plus, Sparkles, Trash2 } from '@lucide/vue'
import type { LearningCollection, LearningSessionSummary, PersonalSource, PersonalSpace } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import { personalLearning } from './api'
import AddMaterialDialog from './AddMaterialDialog.vue'
import ChatList from './ChatList.vue'
import ConfirmDelete from './ConfirmDelete.vue'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import MaterialSheet from './MaterialSheet.vue'
import RenameDialog from './RenameDialog.vue'
import StudyTutor from './StudyTutor.vue'
import TutorSheet from './TutorSheet.vue'
import { spacePath } from './outline'
import { boardRoute, spaceRoute } from './routes'
import { useStudyChat } from './useStudyChat'

/** A learner's notebook: boards, chats and the materials the tutor can use, with the courses it is linked to. */
const props = defineProps<{ space: PersonalSpace; catalog: LearningCollection[]; canAsk: boolean; reload: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; renamed: [title: string] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const wide = useMediaQuery('(min-width: 64rem)')
const [DefineBoards, Boards] = createReusableTemplate()
const [DefineChats, Chats] = createReusableTemplate()
const [DefineMaterials, Materials] = createReusableTemplate()
const { busy, message, run } = useManagerTask(error => emit('denied', error))
const tabs = ['boards', 'chats', 'materials'] as const
type Tab = typeof tabs[number]
const tab = computed<Tab>({
  get: () => tabs.find(entry => entry === route.query.tab) ?? 'boards',
  set: value => void router.replace({ query: { ...route.query, tab: value === 'boards' ? undefined : value } }),
})
const title = ref(props.space.title)
const renaming = ref(false)
const deleting = ref(false)
const adding = ref(false)
const removingSource = ref<PersonalSource['id']>()
const reading = shallowRef<{ id: string; title: string; source?: PersonalSource }>()
const readingOpen = computed({ get: () => !!reading.value, set: open => { if (!open) reading.value = undefined } })
const tutorOpen = ref(false)
let pendingBoard: string | undefined

const topics = computed(() => props.catalog.flatMap(collection => collection.spaces.map(space => ({
  ...space, path: spacePath(collection, space.id).map(step => step.title).join(' › '),
}))))
const linked = computed(() => props.space.topicIds.map(id => ({ id, topic: topics.value.find(topic => topic.id === id) })))
const sourceToRemove = computed(() => props.space.sources.find(source => source.id === removingSource.value))

const chat = useStudyChat({
  space: { kind: 'personal', id: props.space.id },
  onOpen: id => void router.replace({ query: { ...route.query, chat: id } }),
  onDenied: error => emit('denied', error),
})
chat.loadChats()
watch(() => route.query.chat, id => {
  if (typeof id !== 'string') return
  tutorOpen.value = true
  if (id !== chat.openId.value) chat.open(id)
}, { immediate: true })
watch(tutorOpen, open => {
  if (!open && route.query.chat) void router.replace({ query: { ...route.query, chat: undefined } })
})

const describe = (entry: LearningSessionSummary) => entry.canvasId
  ? props.space.canvases.find(board => board.id === entry.canvasId)?.title ?? i18n.t('notebookBoardRemoved')
  : undefined

function refresh(signal: AbortSignal) {
  return props.reload(signal)
}

function askTutor() {
  chat.startNew()
  tutorOpen.value = true
}

function createBoard() {
  pendingBoard ??= crypto.randomUUID()
  const id = pendingBoard
  void run(async signal => {
    await personalLearning.createCanvas(props.space.id, id, i18n.t('personalUntitledCanvas'), signal)
    if (!signal.aborted) await router.push(boardRoute(props.space.id, id))
  }, undefined, 'personalCanvasCreateError')
}

function rename(name: string) {
  void run(async signal => {
    const { space } = await personalLearning.renameSpace(props.space.id, name, signal)
    if (signal.aborted) return
    title.value = space.title
    renaming.value = false
    emit('renamed', space.title)
  }, undefined, 'notebookRenameError')
}

function remove() {
  void run(async signal => {
    await personalLearning.removeSpace(props.space.id, signal)
    if (!signal.aborted) await router.push({ name: 'learning' })
  }, undefined, 'notebookDeleteError')
}

function read(source: { id: string; title: string }) {
  reading.value = { id: source.id, title: source.title }
  void run(async signal => {
    const { source: loaded } = await personalLearning.source(props.space.id, source.id, signal)
    if (!signal.aborted && reading.value?.id === source.id) reading.value = { ...reading.value, source: loaded }
  }, undefined, 'personalSourceError')
}

function removeSource() {
  const id = removingSource.value
  if (!id) return
  void run(async signal => {
    await personalLearning.removeSource(props.space.id, id, signal)
    await refresh(signal)
  }, undefined, 'personalSourceError')
}

function unlink(id: string) {
  void run(async signal => {
    await personalLearning.linkTopic(props.space.id, id, false, signal)
    await refresh(signal)
  }, undefined, 'personalTopicError')
}
</script>

<template>
  <DefineBoards>
    <section class="grid content-start gap-3" aria-labelledby="notebook-boards">
      <div class="flex items-center justify-between gap-2">
        <h2 id="notebook-boards" class="text-lg font-semibold">{{ i18n.t('notebookBoards') }}</h2>
        <Button size="sm" :disabled="busy" @click="createBoard"><Plus aria-hidden="true" />{{ i18n.t('personalNewCanvas') }}</Button>
      </div>
      <div v-if="space.canvases.length" class="grid gap-3 sm:grid-cols-2">
        <RouterLink v-for="board in space.canvases" :key="board.id" :to="boardRoute(space.id, board.id)"
          class="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Card class="h-full gap-1 py-4 transition-colors hover:bg-accent">
            <CardHeader class="px-4">
              <CardTitle class="flex items-center gap-2 text-base"><LayoutDashboard class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span class="wrap-anywhere" dir="auto">{{ board.title }}</span></CardTitle>
              <CardDescription class="line-clamp-2 wrap-anywhere" dir="auto">{{ board.goal || i18n.t('notebookNoGoal') }}</CardDescription>
            </CardHeader>
          </Card>
        </RouterLink>
      </div>
      <Empty v-else class="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><LayoutDashboard aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('notebookNoBoards') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('personalCanvasesEmpty') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </section>
  </DefineBoards>

  <DefineChats>
    <section class="grid content-start gap-3" aria-labelledby="notebook-chats">
      <div class="flex items-center justify-between gap-2">
        <h2 id="notebook-chats" class="text-lg font-semibold">{{ i18n.t('learningChats') }}</h2>
        <Button v-if="canAsk" size="sm" variant="outline" @click="askTutor"><Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}</Button>
      </div>
      <ChatList :chats="chat.chats.value" kind="personal" :more="!!chat.cursor.value" :busy="chat.busy.value" :describe="describe" @more="chat.loadMoreChats()" />
      <p v-if="!canAsk" class="text-sm text-muted-foreground">{{ i18n.t('learningStudyDenied') }}</p>
    </section>
  </DefineChats>

  <DefineMaterials>
    <section class="grid content-start gap-3" aria-labelledby="notebook-materials">
      <div class="flex items-center justify-between gap-2">
        <h2 id="notebook-materials" class="text-lg font-semibold">{{ i18n.t('canvasMaterials') }}</h2>
        <Button size="sm" variant="outline" @click="adding = true"><Plus aria-hidden="true" />{{ i18n.t('notebookAddMaterial') }}</Button>
      </div>
      <ItemGroup v-if="space.sources.length" class="gap-1">
        <Item v-for="source in space.sources" :key="source.id" size="sm" variant="outline" class="px-3">
          <ItemMedia variant="icon"><FileText aria-hidden="true" /></ItemMedia>
          <ItemContent class="min-w-0">
            <ItemTitle><button type="button" class="text-start wrap-anywhere hover:underline" dir="auto" @click="read(source)">{{ source.title }}</button></ItemTitle>
            <ItemDescription>{{ i18n.t('notebookSections', { n: source.locators.length }) }}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('personalRemoveNamed', { title: source.title })" :disabled="busy"
              @click="removingSource = source.id"><Trash2 aria-hidden="true" /></Button>
          </ItemActions>
        </Item>
      </ItemGroup>
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('personalSourcesEmpty') }}</p>

      <h3 class="mt-2 font-semibold">{{ i18n.t('personalLinkedTopics') }}</h3>
      <ItemGroup v-if="linked.length" class="gap-1">
        <Item v-for="entry in linked" :key="entry.id" size="sm" class="px-2">
          <ItemMedia variant="icon"><BookOpen aria-hidden="true" /></ItemMedia>
          <ItemContent class="min-w-0">
            <ItemTitle>
              <RouterLink v-if="entry.topic" :to="spaceRoute(entry.id)" class="wrap-anywhere hover:underline" :lang="entry.topic.locale" dir="auto">{{ entry.topic.path }}</RouterLink>
              <span v-else class="text-muted-foreground">{{ i18n.t('learningSpaceUnavailable') }}</span>
            </ItemTitle>
          </ItemContent>
          <ItemActions>
            <Button variant="ghost" size="icon-sm" :disabled="busy" :aria-label="i18n.t('personalUnlinkNamed', { title: entry.topic?.title ?? '' })" @click="unlink(entry.id)">
              <Link2Off aria-hidden="true" />
            </Button>
          </ItemActions>
        </Item>
      </ItemGroup>
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('notebookNoCourses') }}</p>
      <template v-if="space.practice.length">
        <h3 class="mt-2 font-semibold">{{ i18n.t('personalPracticeSets') }}</h3>
        <ItemGroup class="gap-1">
          <Item v-for="set in space.practice" :key="`${set.slug}:${set.locale}`" as-child size="sm" class="px-2">
            <RouterLink :to="{ name: 'my-practice', query: { set: set.slug, locale: set.locale } }">
              <ItemMedia variant="icon"><ListChecks aria-hidden="true" /></ItemMedia>
              <ItemContent><ItemTitle :lang="set.locale" dir="auto">{{ set.title }}</ItemTitle></ItemContent>
            </RouterLink>
          </Item>
        </ItemGroup>
      </template>
    </section>
  </DefineMaterials>

  <article class="grid gap-6">
    <LearningBreadcrumb :trail="[{ label: i18n.t('learningTitle'), to: { name: 'learning' } }]" :current="title" />
    <header class="flex flex-wrap items-start gap-3">
      <div class="min-w-0 flex-1">
        <p class="text-sm text-muted-foreground">{{ i18n.t('notebook') }}</p>
        <h1 class="text-3xl font-bold tracking-tight wrap-anywhere sm:text-4xl" dir="auto">{{ title }}</h1>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="icon" :aria-label="i18n.t('notebookActions')"><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem @select="renaming = true"><Pencil aria-hidden="true" />{{ i18n.t('learningRename') }}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" @select="deleting = true"><Trash2 aria-hidden="true" />{{ i18n.t('notebookDelete') }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <WorkspaceNotice v-if="message && !renaming" :text="i18n.t(message)" tone="error" />

    <div v-if="wide" class="grid grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)] items-start gap-10">
      <Boards />
      <div class="grid gap-10">
        <Chats />
        <Materials />
      </div>
    </div>
    <Tabs v-else v-model="tab" class="gap-4">
      <TabsList class="w-full">
        <TabsTrigger value="boards">{{ i18n.t('notebookBoards') }}</TabsTrigger>
        <TabsTrigger value="chats">{{ i18n.t('learningChats') }}</TabsTrigger>
        <TabsTrigger value="materials">{{ i18n.t('canvasMaterials') }}</TabsTrigger>
      </TabsList>
      <TabsContent value="boards"><Boards /></TabsContent>
      <TabsContent value="chats"><Chats /></TabsContent>
      <TabsContent value="materials"><Materials /></TabsContent>
    </Tabs>
  </article>

  <TutorSheet v-model:open="tutorOpen">
    <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskNotebook" closable
      @close="tutorOpen = false" @denied="emit('denied', $event)" />
  </TutorSheet>
  <MaterialSheet v-model:open="readingOpen" :title="reading?.title" :sections="reading?.source?.sections" />
  <AddMaterialDialog v-model:open="adding" :space="space" :catalog="catalog" @added="run(refresh)" @denied="emit('denied', $event)" />
  <RenameDialog v-model:open="renaming" title="notebookRename" label="notebookName" :value="title" :busy="busy" :error="message" @save="rename" />
  <ConfirmDelete v-model:open="deleting" :title="i18n.t('notebookDeleteTitle', { title })" :description="i18n.t('notebookDeleteDescription')"
    :action="i18n.t('notebookDelete')" @confirm="remove" />
  <ConfirmDelete :open="!!removingSource" :title="i18n.t('notebookRemoveMaterialTitle', { title: sourceToRemove?.title ?? '' })"
    :description="i18n.t('notebookRemoveMaterialDescription')" :action="i18n.t('personalRemoveSource')"
    @update:open="open => { if (!open) removingSource = undefined }" @confirm="removeSource" />
</template>
