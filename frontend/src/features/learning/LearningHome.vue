<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, BookOpen, MessagesSquare, NotebookPen, Plus } from '@lucide/vue'
import type { LearningHome, PersonalSpaceSummary } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/PageHeader.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Progress } from '@/ui/components/progress'
import NewNotebookDialog from './NewNotebookDialog.vue'
import { coursesOf, resumeLesson, type OutlineTopic } from './outline'
import { chatRoute, lessonRoute, notebookRoute, spaceRoute } from './routes'
import { relativeTime } from './time'

/**
 * Learning's start page: where to pick up (the next lesson and the latest chats), the courses of each exam with the
 * learner's progress, and the learner's own notebooks.
 */
const props = defineProps<{ home: LearningHome; canReadGuided: boolean; canUsePersonal: boolean }>()
const emit = defineEmits<{ created: [notebook: PersonalSpaceSummary]; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const creating = ref(false)

const exams = computed(() => props.home.collections
  .map(collection => ({ id: collection.id, title: collection.title, courses: coursesOf([collection]) }))
  .filter(exam => exam.courses.length))
const resume = computed(() => resumeLesson(props.home, exams.value.flatMap(exam => exam.courses)))

const percent = (outline: OutlineTopic) => outline.total ? outline.completed / outline.total * 100 : 0
</script>

<template>
  <div class="grid gap-10">
    <PageHeader :title="i18n.t('learningTitle')" />

    <section v-if="resume || home.recentSessions.length" aria-labelledby="learning-continue" class="grid gap-4"
      :class="{ 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]': resume && home.recentSessions.length }">
      <h2 id="learning-continue" class="sr-only">{{ i18n.t('learningContinue') }}</h2>
      <Card v-if="resume" class="gap-4">
        <CardHeader>
          <CardDescription>{{ i18n.t('learningContinue') }} · <span v-bind="i18n.content">{{ resume.course.outline.space.title }}</span></CardDescription>
          <CardTitle class="text-xl wrap-anywhere" v-bind="i18n.content">{{ resume.lesson.title }}</CardTitle>
        </CardHeader>
        <CardContent class="grid gap-1.5">
          <Progress :model-value="percent(resume.course.outline)" :aria-label="i18n.t('learningProgress')" />
          <p class="text-sm text-muted-foreground">{{ i18n.t('learningLessonsCount', { done: resume.course.outline.completed, total: resume.course.outline.total }) }}</p>
        </CardContent>
        <CardFooter>
          <Button as-child>
            <RouterLink :to="lessonRoute(resume.lesson.id)">{{ i18n.t('learningContinueLesson') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
          </Button>
        </CardFooter>
      </Card>
      <Card v-if="home.recentSessions.length" class="gap-3">
        <CardHeader><CardTitle class="text-base">{{ i18n.t('learningRecentChats') }}</CardTitle></CardHeader>
        <CardContent>
          <ItemGroup class="gap-1">
            <Item v-for="chat in home.recentSessions" :key="chat.id" as-child size="sm" class="px-2 py-2">
              <RouterLink :to="chatRoute(chat, chat.kind)">
                <ItemMedia variant="icon"><MessagesSquare aria-hidden="true" /></ItemMedia>
                <ItemContent class="min-w-0">
                  <ItemTitle class="line-clamp-1 wrap-anywhere" dir="auto">{{ chat.title }}</ItemTitle>
                  <ItemDescription class="line-clamp-1">{{ [chat.anchorTitle ?? chat.spaceTitle, relativeTime(chat.updatedAt, i18n.locale)].join(' · ') }}</ItemDescription>
                </ItemContent>
              </RouterLink>
            </Item>
          </ItemGroup>
        </CardContent>
      </Card>
    </section>

    <section v-if="canReadGuided" aria-labelledby="learning-courses" class="grid gap-5">
      <h2 id="learning-courses" class="text-xl font-semibold">{{ i18n.t('learningCourses') }}</h2>
      <Empty v-if="!exams.length" class="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><BookOpen aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('learningNoCourses') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('learningEmptyLibrary') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
      <section v-for="exam in exams" :key="exam.id" class="grid gap-3" :aria-labelledby="`exam-${exam.id}`">
        <h3 :id="`exam-${exam.id}`" class="text-sm font-medium text-muted-foreground" v-bind="i18n.content">{{ exam.title }}</h3>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <RouterLink v-for="course in exam.courses" :key="course.outline.space.id" :to="spaceRoute(course.outline.space.id)"
            class="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Card class="h-full gap-3 py-4 transition-colors hover:bg-accent">
              <CardHeader class="px-4">
                <CardTitle class="text-base wrap-anywhere" v-bind="i18n.content">{{ course.outline.space.title }}</CardTitle>
              </CardHeader>
              <CardContent class="grid gap-1.5 px-4">
                <Progress :model-value="percent(course.outline)" :aria-label="i18n.t('learningProgress')" />
                <p class="text-sm text-muted-foreground">{{ i18n.t('learningLessonsCount', { done: course.outline.completed, total: course.outline.total }) }}</p>
              </CardContent>
            </Card>
          </RouterLink>
        </div>
      </section>
    </section>

    <section v-if="canUsePersonal" aria-labelledby="learning-notebooks" class="grid gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="learning-notebooks" class="text-xl font-semibold">{{ i18n.t('learningNotebooks') }}</h2>
        <Button size="sm" @click="creating = true"><Plus aria-hidden="true" />{{ i18n.t('learningNewNotebook') }}</Button>
      </div>
      <div v-if="home.personalSpaces.length" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Item v-for="notebook in home.personalSpaces" :key="notebook.id" as-child variant="outline">
          <RouterLink :to="notebookRoute(notebook.id)">
            <ItemMedia variant="icon"><NotebookPen aria-hidden="true" /></ItemMedia>
            <ItemContent class="min-w-0"><ItemTitle class="wrap-anywhere" dir="auto">{{ notebook.title }}</ItemTitle></ItemContent>
          </RouterLink>
        </Item>
      </div>
      <Empty v-else class="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><NotebookPen aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('learningNoNotebooks') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('personalSpacesEmpty') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </section>
  </div>
  <NewNotebookDialog v-model:open="creating" @created="emit('created', $event)" @denied="emit('denied', $event)" />
</template>
