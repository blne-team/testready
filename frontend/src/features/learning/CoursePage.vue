<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, FileText, Sparkles } from '@lucide/vue'
import type { LearningCollection, LearningSessionSummary, LearningSpace, LessonMaterial } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import PageHeader from '@/ui/PageHeader.vue'
import { Button } from '@/ui/components/button'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Progress } from '@/ui/components/progress'
import ChatList from './ChatList.vue'
import MaterialSheet from './MaterialSheet.vue'
import StudyTutor from './StudyTutor.vue'
import TutorSheet from './TutorSheet.vue'
import { buildOutline, nextIncomplete, outlineLessons } from './outline'
import { lessonRoute } from './routes'
import { useStudyChat } from './useStudyChat'

/**
 * A course or one of its topics: its description, progress and the way back in, and the materials and chats that belong
 * to it. Its topics and lessons are in Learning's sidebar.
 */
const props = defineProps<{ space: LearningSpace; collection?: LearningCollection; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const tutorOpen = ref(false)
const reading = shallowRef<LessonMaterial>()
const readingOpen = computed({ get: () => !!reading.value, set: open => { if (!open) reading.value = undefined } })

const outline = computed(() => props.collection ? buildOutline(props.collection, props.space.id) : undefined)
const lessons = computed(() => outline.value ? outlineLessons(outline.value) : [])
const resume = computed(() => outline.value && (nextIncomplete(outline.value) ?? lessons.value[0]))
const started = computed(() => lessons.value.some(lesson => lesson.completed))
const done = computed(() => !!outline.value?.total && outline.value.completed === outline.value.total)

const chat = useStudyChat({
  space: { kind: 'guided', id: props.space.id },
  onOpen: id => void router.replace({ query: { ...route.query, chat: id } }),
  onDenied: error => emit('denied', error),
})
void chat.loadChats()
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
  <article class="grid gap-8">
    <header class="grid gap-4">
      <PageHeader :title="space.title" v-bind="i18n.content" />
      <MarkdownText v-if="space.description" class="max-w-prose text-muted-foreground" :text="space.description" v-bind="i18n.content" />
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
      <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
    </header>

    <div class="grid items-start gap-10 lg:grid-cols-2">
      <section class="grid content-start gap-3" aria-labelledby="course-materials">
        <h2 id="course-materials" class="text-lg font-semibold">{{ i18n.t('canvasMaterials') }}</h2>
        <ItemGroup v-if="space.materials.length" class="gap-1">
          <Item v-for="source in space.materials" :key="source.materialId + ':' + source.id" as="button" type="button" size="sm"
            class="px-2 text-start hover:bg-accent" v-bind="i18n.content" @click="reading = source">
            <ItemMedia variant="icon"><FileText aria-hidden="true" /></ItemMedia>
            <ItemContent class="min-w-0">
              <ItemTitle class="wrap-anywhere">{{ source.title }}</ItemTitle>
              <ItemDescription v-if="source.edition || source.locator">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</ItemDescription>
            </ItemContent>
          </Item>
        </ItemGroup>
        <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningNoSources') }}</p>
      </section>

      <section class="grid content-start gap-3" aria-labelledby="course-chats">
        <div class="flex items-center justify-between gap-2">
          <h2 id="course-chats" class="text-lg font-semibold">{{ i18n.t('learningChats') }}</h2>
          <Button v-if="canAsk" size="sm" variant="outline" @click="askTutor"><Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}</Button>
        </div>
        <ChatList :chats="chat.chats.value" kind="guided" :more="!!chat.cursor.value" :busy="chat.busy.value" :describe="describe" @more="chat.loadMoreChats()" />
        <p v-if="!canAsk" class="text-sm text-muted-foreground">{{ i18n.t('learningStudyDenied') }}</p>
      </section>
    </div>
  </article>

  <TutorSheet v-if="canAsk" v-model:open="tutorOpen">
    <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskCourse" closable
      @close="tutorOpen = false" @denied="emit('denied', $event)" />
  </TutorSheet>
  <MaterialSheet v-model:open="readingOpen" :title="reading?.title" :lang="i18n.contentLocale"
    :details="reading && [reading.edition, reading.locator].filter(Boolean).join(' · ')"
    :sections="reading && [{ locator: '', text: reading.text }]" :source-url="reading?.sourceUrl || undefined" />
</template>
