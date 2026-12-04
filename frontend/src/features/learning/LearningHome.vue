<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, BookOpen, MessagesSquare, NotebookPen, Plus } from '@lucide/vue'
import { findLocale, personalLearningLimits, type LearningHome } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { Progress } from '@/ui/components/progress'
import { personalLearning } from './api'
import { buildOutline, nextIncomplete, offersLocale, outlineLocale, spacePath, type OutlineTopic } from './outline'
import { chatRoute, lessonRoute, notebookRoute, spaceRoute } from './routes'
import { relativeTime } from './time'

/**
 * Learning's start page: where to pick up (the next lesson and the latest chats), the courses of each exam with the
 * learner's progress, in the reader's language when there are courses in it, and the learner's own notebooks.
 */
const props = defineProps<{ home: LearningHome; canReadGuided: boolean; canUsePersonal: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const router = useRouter()
const { busy, message, run } = useRequestTask(error => emit('denied', error))
const creating = ref(false)
const notebookName = ref('')
let pendingNotebook: string | undefined

type Course = { outline: OutlineTopic; collectionId: string; collectionTitle: string }
const allCourses = computed(() => props.home.collections.map(collection => ({
  id: collection.id, title: collection.title,
  courses: collection.spaces.filter(space => space.parentId === null).flatMap(space => {
    const outline = buildOutline(collection, space.id, outlineLocale(collection, space.id, i18n.locale))
    return outline ? [{ outline, collectionId: collection.id, collectionTitle: collection.title, local: offersLocale(collection, space.id, i18n.locale) }] : []
  }),
})))
// Courses in the reader's language; when none are, every course with its language badge.
const anyLocal = computed(() => allCourses.value.some(exam => exam.courses.some(course => course.local)))
const exams = computed(() => allCourses.value
  .map(exam => ({ ...exam, courses: exam.courses.filter(course => !anyLocal.value || course.local) }))
  .filter(exam => exam.courses.length))
const courses = computed<Course[]>(() => exams.value.flatMap(exam => exam.courses))

/** The course of the latest guided chat, then a course in progress, then the first with lessons left. */
const resume = computed(() => {
  const recent = props.home.recentSessions.find(session => session.kind === 'guided')
  const recentCourse = recent && props.home.collections.map(collection => spacePath(collection, recent.spaceId)[0]?.id).find(Boolean)
  const candidates = [
    courses.value.find(course => course.outline.space.id === recentCourse),
    courses.value.find(course => course.outline.completed > 0 && course.outline.completed < course.outline.total),
    courses.value.find(course => course.outline.completed < course.outline.total),
  ]
  const course = candidates.find(candidate => candidate && nextIncomplete(candidate.outline))
  return course && { course, lesson: nextIncomplete(course.outline)! }
})

const language = (locale: string) => locale !== i18n.locale ? findLocale(locale)?.nativeName : undefined
const percent = (outline: OutlineTopic) => outline.total ? outline.completed / outline.total * 100 : 0

function createNotebook() {
  const name = notebookName.value.trim()
  if (!name) return
  pendingNotebook ??= crypto.randomUUID()
  const id = pendingNotebook
  void run(async signal => {
    const { space } = await personalLearning.createSpace(id, name, signal)
    if (!signal.aborted) await router.push(notebookRoute(space.id))
  }, undefined, 'personalSpaceCreateError')
}
</script>

<template>
  <div class="grid gap-10">
    <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">{{ i18n.t('learningTitle') }}</h1>

    <section v-if="resume || home.recentSessions.length" aria-labelledby="learning-continue" class="grid gap-4"
      :class="{ 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]': resume && home.recentSessions.length }">
      <h2 id="learning-continue" class="sr-only">{{ i18n.t('learningContinue') }}</h2>
      <Card v-if="resume" class="gap-4">
        <CardHeader>
          <CardDescription>{{ i18n.t('learningContinue') }} · {{ resume.course.outline.space.title }}</CardDescription>
          <CardTitle class="text-xl wrap-anywhere" :lang="resume.lesson.locale" dir="auto">{{ resume.lesson.title }}</CardTitle>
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
        <h3 :id="`exam-${exam.id}`" class="text-sm font-medium text-muted-foreground">{{ exam.title }}</h3>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <RouterLink v-for="course in exam.courses" :key="course.outline.space.id" :to="spaceRoute(course.outline.space.id)"
            class="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Card class="h-full gap-3 py-4 transition-colors hover:bg-accent">
              <CardHeader class="px-4">
                <CardTitle class="flex items-start gap-2 text-base">
                  <span class="min-w-0 flex-1 wrap-anywhere" :lang="course.outline.space.locale" dir="auto">{{ course.outline.space.title }}</span>
                  <Badge v-if="language(course.outline.space.locale)" variant="outline">{{ language(course.outline.space.locale) }}</Badge>
                </CardTitle>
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
        <Dialog v-model:open="creating">
          <DialogTrigger as-child>
            <Button size="sm"><Plus aria-hidden="true" />{{ i18n.t('learningNewNotebook') }}</Button>
          </DialogTrigger>
          <DialogContent class="sm:max-w-md">
            <form class="grid gap-4" @submit.prevent="createNotebook">
              <DialogHeader>
                <DialogTitle>{{ i18n.t('learningNewNotebook') }}</DialogTitle>
                <DialogDescription>{{ i18n.t('personalSpacesEmpty') }}</DialogDescription>
              </DialogHeader>
              <Field>
                <FieldLabel for="notebook-name">{{ i18n.t('notebookName') }}</FieldLabel>
                <Input id="notebook-name" v-model="notebookName" dir="auto" required :maxlength="personalLearningLimits.title" :disabled="busy" />
              </Field>
              <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
              <DialogFooter>
                <Button type="submit" :disabled="busy || !notebookName.trim()">{{ i18n.t('personalCreateSpace') }}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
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
</template>
