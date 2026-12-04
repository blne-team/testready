<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { canLearn, canOpenLearning, type LearningHome, type LearningLesson, type LearningSpace } from '@testready/shared'
import { auth, HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { learning, personalLearning } from './api'

const LearningHomePage = defineAsyncComponent(() => import('./LearningHome.vue'))
const CoursePage = defineAsyncComponent(() => import('./CoursePage.vue'))
const LessonPage = defineAsyncComponent(() => import('./LessonPage.vue'))
const NotebookPage = defineAsyncComponent(() => import('./NotebookPage.vue'))
const BoardPage = defineAsyncComponent(() => import('./BoardPage.vue'))

/**
 * Learning's pages: the home page, a course or topic, a lesson board, a notebook and a notebook board. It checks the
 * session and permissions, loads what the page shows and keeps the learner's library for the outline and breadcrumbs.
 */
const i18n = useI18nStore()
const session = useHostedSession()
const route = useRoute()
const param = (name: string) => computed(() => typeof route.params[name] === 'string' ? route.params[name] as string : '')
const lessonId = param('id')
const spaceId = param('spaceId')
const notebookId = param('personalSpaceId')
const boardId = param('personalCanvasId')
const study = computed(() => route.meta.layout === 'study')
const canReadGuided = computed(() => !!session.account && canLearn(session.account, 'learning.read'))
const canUsePersonal = computed(() => !!session.account && canLearn(session.account, 'personal.use'))
const canRead = computed(() => notebookId.value ? canUsePersonal.value : lessonId.value || spaceId.value ? canReadGuided.value :
  !!session.account && canOpenLearning(session.account))
const canAsk = computed(() => !!session.account && canLearn(session.account, 'ai.lesson_explain'))
const canAskPersonal = computed(() => !!session.account && canLearn(session.account, 'ai.personal_explain'))
const home = ref<LearningHome>()
const lesson = ref<LearningLesson>()
const space = shallowRef<LearningSpace>()
const notebook = shallowRef<Awaited<ReturnType<typeof personalLearning.space>>['space']>()
const board = shallowRef<Awaited<ReturnType<typeof personalLearning.canvas>>>()
const loadedFor = ref<string>()
const loading = ref(true)
const sessionFailed = ref(false)
const signingIn = ref(false)
const error = ref<MessageKey>()
let page = new AbortController()

const collectionOf = (id?: string) => home.value?.collections.find(collection => collection.id === id)
const catalog = computed(() => home.value?.collections ?? [])

function denied(cause: HostedRequestError) {
  if (cause.status === 401) session.clear()
  if (cause.status === 403) {
    loadedFor.value = undefined
    home.value = undefined
    void session.refresh().catch(() => {})
  }
}

async function load() {
  page.abort()
  page = new AbortController()
  const { signal } = page
  const actor = session.account?.id
  lesson.value = undefined
  space.value = undefined
  notebook.value = undefined
  board.value = undefined
  error.value = undefined
  if (!canRead.value || loadedFor.value !== actor) {
    home.value = undefined
    loadedFor.value = undefined
  }
  loading.value = canRead.value
  if (!canRead.value || !actor) return
  const onHome = !lessonId.value && !spaceId.value && !notebookId.value
  try {
    const [library, detail, topic, mine, canvas] = await Promise.all([
      onHome || !loadedFor.value ? learning.home(signal) : undefined,
      lessonId.value ? learning.lesson(lessonId.value, signal) : undefined,
      spaceId.value ? learning.space(spaceId.value, signal) : undefined,
      notebookId.value ? personalLearning.space(notebookId.value, signal) : undefined,
      boardId.value ? personalLearning.canvas(boardId.value, signal) : undefined,
    ])
    if (signal.aborted) return
    if (library) {
      home.value = library
      loadedFor.value = actor
    }
    if (canvas && canvas.details.spaceId !== mine?.space.id) {
      error.value = 'personalCanvasUnavailable'
      return
    }
    lesson.value = detail?.lesson
    space.value = topic?.space
    notebook.value = mine?.space
    board.value = canvas
  } catch (cause) {
    if (signal.aborted) return
    if (cause instanceof HostedRequestError) denied(cause)
    error.value = cause instanceof HostedRequestError && cause.status === 404
      ? boardId.value ? 'personalCanvasUnavailable' : spaceId.value || notebookId.value ? 'learningSpaceUnavailable' : 'lessonUnavailable'
      : 'learningLoadError'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

async function openSession() {
  sessionFailed.value = false
  try {
    await session.read()
  } catch {
    sessionFailed.value = true
  }
}

onMounted(() => void openSession())
watch([canReadGuided, canUsePersonal], () => { loadedFor.value = undefined }, { flush: 'sync' })
watch([lessonId, spaceId, notebookId, boardId, canReadGuided, canUsePersonal, () => session.account?.id], load, { immediate: true })
onUnmounted(() => page.abort())

async function signIn() {
  if (signingIn.value) return
  signingIn.value = true
  try {
    const { url } = await auth.signIn(page.signal)
    session.rememberSignInPath(route.fullPath)
    window.location.assign(url)
  } catch {
    if (!page.signal.aborted) error.value = 'savedSignInFailed'
  } finally {
    signingIn.value = false
  }
}

function changeProgress(completed: boolean) {
  const current = lesson.value
  if (!current) return
  current.completed = completed
  const item = collectionOf(current.collectionId)?.lessons.find(entry => entry.id === current.id)
  if (item?.revision === current.revision) item.completed = completed
}

function reloadLesson() {
  loadedFor.value = undefined
  void load()
}

function renameNotebook(title: string) {
  if (home.value) home.value = { ...home.value, personalSpaces: home.value.personalSpaces.map(entry => entry.id === notebookId.value ? { ...entry, title } : entry) }
}

async function refreshNotebook(signal: AbortSignal) {
  const id = notebookId.value
  const { space: fresh } = await personalLearning.space(id, signal)
  if (!signal.aborted && id === notebookId.value) notebook.value = fresh
}
</script>

<template>
  <div v-if="session.account === undefined || loading || sessionFailed || !session.account || !canRead || error"
    :class="study ? 'grid flex-1 place-items-center p-6' : 'grid gap-4'">
    <div class="grid w-full max-w-xl justify-items-start gap-3">
      <template v-if="sessionFailed && session.account === undefined">
        <WorkspaceNotice :text="i18n.t('learningLoadError')" tone="error" />
        <Button variant="outline" @click="openSession">{{ i18n.t('savedRetry') }}</Button>
      </template>
      <p v-else-if="session.account === undefined || loading" class="flex items-center gap-2 text-muted-foreground" role="status">
        <Spinner aria-hidden="true" />{{ i18n.t('learningLoading') }}
      </p>
      <template v-else-if="!session.account">
        <WorkspaceNotice :text="i18n.t('learningSignIn')" />
        <Button :disabled="signingIn" @click="signIn">{{ i18n.t('savedSignIn') }}</Button>
      </template>
      <WorkspaceNotice v-else-if="!canRead" :text="i18n.t('learningDenied')" />
      <template v-else-if="error">
        <WorkspaceNotice :text="i18n.t(error)" tone="error" />
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" @click="load">{{ i18n.t('savedRetry') }}</Button>
          <Button variant="ghost" as-child><RouterLink :to="{ name: 'learning' }">{{ i18n.t('learningBackHome') }}</RouterLink></Button>
        </div>
      </template>
    </div>
  </div>
  <BoardPage v-else-if="board && notebook" :key="board.details.id" :details="board.details" :initial-canvas="board.canvas" :space="notebook"
    :catalog="catalog" :can-ask="canAskPersonal" :reload="refreshNotebook" @denied="denied" />
  <NotebookPage v-else-if="notebook" :key="notebook.id" :space="notebook" :catalog="catalog" :can-ask="canAskPersonal" :reload="refreshNotebook"
    @denied="denied" @renamed="renameNotebook" />
  <CoursePage v-else-if="space" :key="`${space.id}:${space.revision}`" :space="space" :collection="collectionOf(space.collectionId)"
    :can-ask="canAsk" @denied="denied" />
  <LessonPage v-else-if="lesson" :key="`${lesson.id}:${lesson.revision}`" :lesson="lesson" :collection="collectionOf(lesson.collectionId)"
    :can-ask="canAsk" @denied="denied" @completed="changeProgress" @changed="reloadLesson" />
  <LearningHomePage v-else-if="home" :home="home" :can-read-guided="canReadGuided" :can-use-personal="canUsePersonal" @denied="denied" />
</template>
