<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { ArrowRight, FileText, Sparkles } from '@lucide/vue'
import type { LearningCollection, LearningSessionSummary, LearningSpace, LessonMaterial } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/ui/components/empty'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Progress } from '@/ui/components/progress'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import ChatList from './ChatList.vue'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import MaterialSheet from './MaterialSheet.vue'
import OutlineTree from './OutlineTree.vue'
import StudyTutor from './StudyTutor.vue'
import TutorSheet from './TutorSheet.vue'
import { buildOutline, nextIncomplete, outlineLessons, outlineLocale, spacePath } from './outline'
import { lessonRoute, spaceRoute } from './routes'
import { useStudyChat } from './useStudyChat'

/**
 * A course or one of its topics: progress, the way back in, the outline of topics and lessons, and the materials and
 * chats that belong to it.
 */
const props = defineProps<{ space: LearningSpace; collection?: LearningCollection; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const wide = useMediaQuery('(min-width: 64rem)')
const [DefineMaterials, Materials] = createReusableTemplate()
const [DefineChats, Chats] = createReusableTemplate()
const tabs = ['outline', 'materials', 'chats'] as const
type Tab = typeof tabs[number]
const tab = computed<Tab>({
  get: () => tabs.find(entry => entry === route.query.tab) ?? 'outline',
  set: value => void router.replace({ query: { ...route.query, tab: value === 'outline' ? undefined : value } }),
})
const tutorOpen = ref(false)
const reading = shallowRef<LessonMaterial>()
const readingOpen = computed({ get: () => !!reading.value, set: open => { if (!open) reading.value = undefined } })

const path = computed(() => props.collection ? spacePath(props.collection, props.space.id) : [])
const preferred = computed(() => props.collection ? outlineLocale(props.collection, props.space.id, i18n.locale) : null)
// The reader's language when the course offers it, otherwise every language with its badge.
const outline = computed(() => props.collection ? buildOutline(props.collection, props.space.id, preferred.value) : undefined)
const lessons = computed(() => outline.value ? outlineLessons(outline.value) : [])
const resume = computed(() => outline.value && (nextIncomplete(outline.value) ?? lessons.value[0]))
const started = computed(() => lessons.value.some(lesson => lesson.completed))
const done = computed(() => !!outline.value?.total && outline.value.completed === outline.value.total)
const trail = computed(() => [
  { label: i18n.t('learningTitle'), to: { name: 'learning' } },
  ...path.value.slice(0, -1).map(space => ({ label: space.title, to: spaceRoute(space.id), lang: space.locale })),
])

const chat = useStudyChat({
  space: { kind: 'guided', id: props.space.id },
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

const lessonTitle = (id: string) => props.collection?.lessons.find(lesson => lesson.id === id)?.title
const topicTitle = (id: string) => props.collection?.spaces.find(space => space.id === id)?.title
const describe = (entry: LearningSessionSummary) => entry.lessonId ? lessonTitle(entry.lessonId)
  : entry.spaceId !== props.space.id ? topicTitle(entry.spaceId) : undefined

function askTutor() {
  chat.startNew()
  tutorOpen.value = true
}
</script>

<template>
  <DefineMaterials>
    <section class="grid content-start gap-3" aria-labelledby="course-materials">
      <h2 id="course-materials" class="text-lg font-semibold">{{ i18n.t('canvasMaterials') }}</h2>
      <ItemGroup v-if="space.materials.length" class="gap-1">
        <Item v-for="source in space.materials" :key="source.materialId + ':' + source.id" as="button" type="button" size="sm"
          class="px-2 text-start hover:bg-accent" :lang="source.locale" @click="reading = source">
          <ItemMedia variant="icon"><FileText aria-hidden="true" /></ItemMedia>
          <ItemContent class="min-w-0">
            <ItemTitle class="wrap-anywhere" dir="auto">{{ source.title }}</ItemTitle>
            <ItemDescription v-if="source.edition || source.locator">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</ItemDescription>
          </ItemContent>
        </Item>
      </ItemGroup>
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningNoSources') }}</p>
    </section>
  </DefineMaterials>

  <DefineChats>
    <section class="grid content-start gap-3" aria-labelledby="course-chats">
      <div class="flex items-center justify-between gap-2">
        <h2 id="course-chats" class="text-lg font-semibold">{{ i18n.t('learningChats') }}</h2>
        <Button v-if="canAsk" size="sm" variant="outline" @click="askTutor"><Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}</Button>
      </div>
      <ChatList :chats="chat.chats.value" kind="guided" :more="!!chat.cursor.value" :busy="chat.busy.value" :describe="describe" @more="chat.loadMoreChats()" />
      <p v-if="!canAsk" class="text-sm text-muted-foreground">{{ i18n.t('learningStudyDenied') }}</p>
    </section>
  </DefineChats>

  <article class="grid gap-6">
    <LearningBreadcrumb :trail="trail" :current="space.title" :current-lang="space.locale" />
    <header class="grid gap-4">
      <div>
        <p class="text-sm text-muted-foreground">{{ space.collectionTitle }}</p>
        <h1 class="mt-1 text-3xl font-bold tracking-tight wrap-anywhere sm:text-4xl" :lang="space.locale" dir="auto">{{ space.title }}</h1>
      </div>
      <MarkdownText v-if="space.description" class="max-w-prose text-muted-foreground" :text="space.description" :lang="space.locale" dir="auto" />
      <div v-if="outline?.total" class="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div class="grid w-full max-w-xs gap-1.5">
          <Progress :model-value="outline.completed / outline.total * 100" :aria-label="i18n.t('learningProgress')" />
          <p class="text-sm text-muted-foreground">{{ i18n.t('learningLessonsCount', { done: outline.completed, total: outline.total }) }}</p>
        </div>
        <Button v-if="resume" as-child>
          <RouterLink :to="lessonRoute(resume.id)">
            <span class="max-w-[16rem] truncate">{{ i18n.t(done ? 'learningReview' : started ? 'learningContinueNamed' : 'learningStartNamed', { title: resume.title }) }}</span>
            <ArrowRight class="rtl:rotate-180" aria-hidden="true" />
          </RouterLink>
        </Button>
      </div>
    </header>

    <div class="grid items-start gap-10" :class="{ 'grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]': wide }">
      <Tabs :model-value="wide ? 'outline' : tab" class="gap-4" @update:model-value="value => tab = value as Tab">
        <TabsList v-if="!wide" class="w-full">
          <TabsTrigger value="outline">{{ i18n.t('learningOutline') }}</TabsTrigger>
          <TabsTrigger value="materials">{{ i18n.t('canvasMaterials') }}</TabsTrigger>
          <TabsTrigger value="chats">{{ i18n.t('learningChats') }}</TabsTrigger>
        </TabsList>
        <TabsContent value="outline" class="grid gap-3">
          <h2 class="text-lg font-semibold max-lg:sr-only">{{ i18n.t('learningOutline') }}</h2>
          <OutlineTree v-if="outline && (outline.lessons.length || outline.topics.length)" :topic="outline" />
          <Empty v-else class="border">
            <EmptyHeader>
              <EmptyTitle>{{ i18n.t('learningOutlineEmptyTitle') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t('learningOutlineEmpty') }}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </TabsContent>
        <template v-if="!wide">
          <TabsContent value="materials"><Materials /></TabsContent>
          <TabsContent value="chats"><Chats /></TabsContent>
        </template>
      </Tabs>
      <aside v-if="wide" class="grid gap-10">
        <Materials />
        <Chats />
      </aside>
    </div>
  </article>

  <TutorSheet v-model:open="tutorOpen">
    <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskCourse" closable
      @close="tutorOpen = false" @denied="emit('denied', $event)" />
  </TutorSheet>
  <MaterialSheet v-model:open="readingOpen" :title="reading?.title" :lang="reading?.locale"
    :details="reading && [reading.edition, reading.locator].filter(Boolean).join(' · ')"
    :sections="reading && [{ locator: '', text: reading.text }]" :source-url="reading?.sourceUrl || undefined" />
</template>
