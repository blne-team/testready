<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { FolderIcon } from '@heroicons/vue/24/outline'
import { canLearn, canOpenLearning, findLocale, type LearningCollection, type LearningLesson, type LearningSpace, type LearningSpaceSummary, type PersonalSpaceSummary } from '@exameow/shared'
import { hosted, HostedRequestError } from '@/api/hosted'
import { learning } from '@/api/learning'
import { personalLearning, personalSpaceRoute } from '@/api/personalLearning'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import type { MessageKey } from '@/config/copy'
import { useHostedSession } from '@/stores/hostedSession'
import { useI18nStore } from '@/stores/i18n'

const PersonalLearningHome = defineAsyncComponent(() => import('@/components/learning/PersonalLearningHome.vue'))
const PersonalLearningSpacePanel = defineAsyncComponent(() => import('@/components/learning/PersonalLearningSpacePanel.vue'))
const PersonalCanvasPanel = defineAsyncComponent(() => import('@/components/learning/PersonalCanvasPanel.vue'))
const LearningSpacePanel = defineAsyncComponent(() => import('@/components/learning/LearningSpacePanel.vue'))
const LessonCanvasPanel = defineAsyncComponent(() => import('@/components/learning/LessonCanvasPanel.vue'))

const i18n = useI18nStore()
const session = useHostedSession()
const route = useRoute()
const id = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const spaceId = computed(() => typeof route.params.spaceId === 'string' ? route.params.spaceId : '')
const personalSpaceId = computed(() => typeof route.params.personalSpaceId === 'string' ? route.params.personalSpaceId : '')
const personalCanvasId = computed(() => typeof route.params.personalCanvasId === 'string' ? route.params.personalCanvasId : '')
const personalSpaces = ref<PersonalSpaceSummary[]>([])
const personalSpace = shallowRef<Awaited<ReturnType<typeof personalLearning.space>>>()
const personalCanvas = shallowRef<Awaited<ReturnType<typeof personalLearning.canvas>>>()
const canReadGuided = computed(() => !!session.account && canLearn(session.account, 'learning.read'))
const canUsePersonal = computed(() => !!session.account && canLearn(session.account, 'personal.use'))
const canRead = computed(() => personalSpaceId.value ? canUsePersonal.value : id.value || spaceId.value ? canReadGuided.value :
  !!session.account && canOpenLearning(session.account))
const canAsk = computed(() => !!session.account && canLearn(session.account, 'ai.lesson_explain'))
const canAskPersonal = computed(() => !!session.account && canLearn(session.account, 'ai.personal_explain'))
const catalog = ref<LearningCollection[]>([])
const lesson = ref<LearningLesson>()
const space = ref<LearningSpace>()
const loadedFor = ref<string>()
const loading = ref(true)
const sessionFailed = ref(false)
const busy = ref(false)
const lessonError = ref<MessageKey>()
const actionError = ref<MessageKey>()
let page = new AbortController()

const orderedCollections = computed(() => catalog.value.map(collection => ({
  ...collection,
  lessons: [...collection.lessons].sort((a, b) => Number(b.locale === i18n.locale) - Number(a.locale === i18n.locale)),
})))
const outline = computed(() => orderedCollections.value.find(collection => collection.id === (space.value?.collectionId ?? lesson.value?.collectionId)))
const outlineLessons = computed(() => outline.value?.lessons.filter(item => item.spaceId === lesson.value?.spaceId && item.locale === lesson.value?.locale) ?? [])
const breadcrumbs = computed(() => {
  const path: LearningSpaceSummary[] = []
  const byId = new Map(outline.value?.spaces.map(item => [item.id, item]))
  let parent: string | null | undefined = space.value?.parentId ?? lesson.value?.spaceId
  while (parent) {
    const item = byId.get(parent)
    if (!item) break
    path.unshift(item)
    parent = item.parentId
  }
  return path
})

function resetLesson() {
  page.abort()
  page = new AbortController()
  lesson.value = undefined
  space.value = undefined
  personalSpace.value = undefined
  personalCanvas.value = undefined
  busy.value = false
  actionError.value = undefined
}

function denied(error: HostedRequestError) {
  if (error.status === 401) session.clear()
  if (error.status === 403) {
    loadedFor.value = undefined
    catalog.value = []
    personalSpaces.value = []
    void session.refresh().catch(() => {})
  }
}

async function load() {
  resetLesson()
  const { signal } = page
  const actor = session.account?.id
  if (!canRead.value || loadedFor.value !== actor) {
    catalog.value = []
    personalSpaces.value = []
    loadedFor.value = undefined
  }
  loading.value = canRead.value
  lessonError.value = undefined
  if (!canRead.value || !actor) return
  try {
    const [library, detail, workspace, mySpace, myCanvas] = await Promise.all([
      loadedFor.value && (id.value || spaceId.value || personalSpaceId.value) ? undefined : learning.list(signal),
      id.value ? learning.lesson(id.value, signal) : undefined,
      spaceId.value ? learning.space(spaceId.value, signal) : undefined,
      personalSpaceId.value ? personalLearning.space(personalSpaceId.value, signal) : undefined,
      personalCanvasId.value ? personalLearning.canvas(personalCanvasId.value, signal) : undefined,
    ])
    if (signal.aborted) return
    if (library) {
      catalog.value = library.collections
      personalSpaces.value = library.personalSpaces
      loadedFor.value = actor
    }
    lesson.value = detail?.lesson
    space.value = workspace?.space
    if (myCanvas && myCanvas.details.spaceId !== mySpace?.space.id) {
      lessonError.value = 'personalCanvasUnavailable'
      return
    }
    personalSpace.value = mySpace
    personalCanvas.value = myCanvas
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof HostedRequestError) denied(error)
    lessonError.value = error instanceof HostedRequestError && error.status === 404 ? (personalCanvasId.value ? 'personalCanvasUnavailable' : spaceId.value || personalSpaceId.value ? 'learningSpaceUnavailable' : 'lessonUnavailable') : 'learningLoadError'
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
watch([id, spaceId, personalSpaceId, personalCanvasId, canReadGuided, canUsePersonal, () => session.account?.id], load, { immediate: true })
onUnmounted(() => page.abort())

async function act(work: (signal: AbortSignal) => Promise<void>, errorLabel: MessageKey) {
  if (busy.value) return
  const { signal } = page
  busy.value = true
  actionError.value = undefined
  try {
    await work(signal)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof HostedRequestError) {
      denied(error)
      if (error.code === 'lesson_changed') {
        loadedFor.value = undefined
        await load()
        actionError.value = 'lessonChanged'
        return
      }
    }
    actionError.value = errorLabel
  } finally {
    if (!signal.aborted) busy.value = false
  }
}

function signIn() {
  void act(async signal => {
    const { url } = await hosted.signIn(signal)
    if (signal.aborted) return
    session.rememberSignInPath(route.fullPath)
    window.location.assign(url)
  }, 'savedSignInFailed')
}

function changeProgress(completed: boolean) {
  const current = lesson.value
  if (!current) return
  current.completed = completed
  const item = catalog.value.find(collection => collection.id === current.collectionId)?.lessons.find(item => item.id === current.id)
  if (item?.revision === current.revision) item.completed = completed
}

function reloadLesson() {
  loadedFor.value = undefined
  void load()
}

async function refreshPersonalSpace(signal: AbortSignal) {
  const id = personalSpaceId.value
  const detail = await personalLearning.space(id, signal)
  if (!signal.aborted && id === personalSpaceId.value) personalSpace.value = detail
}

const spaceRoute = (spaceId: string) => ({ name: 'learning-space', params: { spaceId } })
</script>

<template>
  <section class="learning" :class="{ 'learning--canvas': lesson || personalCanvas, 'learning--opening-canvas': (id || personalCanvasId) && !(lesson || personalCanvas) }">
    <nav v-if="id || spaceId || personalSpaceId" class="learning-breadcrumbs" :aria-label="i18n.t('learningPath')">
      <RouterLink :to="{ name: 'learning', params: { id: '' } }" class="learning-home">{{ i18n.t('learningTitle') }}</RouterLink>
      <template v-if="personalCanvas && personalSpace">
        <span aria-hidden="true">/</span>
        <RouterLink :to="personalSpaceRoute(personalSpace.space.id)" class="learning-home" dir="auto">{{ personalSpace.space.title }}</RouterLink>
      </template>
      <template v-for="item in breadcrumbs" :key="item.id">
        <span aria-hidden="true">/</span>
        <RouterLink :to="spaceRoute(item.id)" class="learning-home" :lang="item.locale" dir="auto">{{ item.title }}</RouterLink>
      </template>
    </nav>
    <h1 v-else class="learning-heading">{{ i18n.t('learningTitle') }}</h1>

    <div v-if="sessionFailed && session.account === undefined" class="workspace-stack">
      <WorkspaceNotice :text="i18n.t('learningLoadError')" tone="error" />
      <div><button type="button" class="btn-outlined" @click="openSession">{{ i18n.t('savedRetry') }}</button></div>
    </div>
    <WorkspaceNotice v-else-if="session.account === undefined || loading" :text="i18n.t('learningLoading')" />
    <div v-else-if="!session.account" class="workspace-stack">
      <WorkspaceNotice :text="i18n.t('learningSignIn')" />
      <div><button type="button" class="btn-filled" :disabled="busy" @click="signIn">{{ i18n.t('savedSignIn') }}</button></div>
    </div>
    <WorkspaceNotice v-else-if="!canRead" :text="i18n.t('learningDenied')" />
    <div v-else-if="lessonError" class="workspace-stack">
      <WorkspaceNotice :text="i18n.t(lessonError)" tone="error" />
      <div><button type="button" class="btn-outlined" @click="load">{{ i18n.t('savedRetry') }}</button></div>
    </div>
    <PersonalCanvasPanel v-else-if="personalCanvas && personalSpace" :key="personalCanvas.details.id" :details="personalCanvas.details"
      :initial-canvas="personalCanvas.canvas" :space="personalSpace.space" :references="personalSpace.references" :can-ask="canAskPersonal"
      :reload="refreshPersonalSpace" @denied="denied" />
    <PersonalLearningSpacePanel v-else-if="personalSpace" :key="personalSpace.space.id" :space="personalSpace.space"
      :catalog="orderedCollections" :reload="refreshPersonalSpace" @denied="denied" />
    <LearningSpacePanel v-else-if="space" :key="`${space.id}:${space.revision}:${i18n.locale}`"
      :space="space" :collection="outline" :can-ask="canAsk" @denied="denied" />
    <LessonCanvasPanel v-else-if="lesson" :key="`${lesson.id}:${lesson.revision}`" :lesson="lesson"
      :siblings="outlineLessons" :can-ask="canAsk" @denied="denied" @completed="changeProgress" @changed="reloadLesson" />
    <div v-else class="learning-home-content">
      <PersonalLearningHome v-if="canUsePersonal" :spaces="personalSpaces" @denied="denied" />
      <section v-if="canReadGuided" class="learning-library" aria-labelledby="guided-learning-heading">
        <h2 id="guided-learning-heading">{{ i18n.t('personalGuidedTopics') }}</h2>
        <WorkspaceNotice v-if="!orderedCollections.length" :text="i18n.t('learningEmptyLibrary')" />
        <section v-for="collection in orderedCollections" :key="collection.id">
          <h3>{{ collection.title }}</h3>
          <ol>
            <li v-for="item in collection.spaces.filter(item => item.parentId === null)" :key="item.id">
              <RouterLink :to="spaceRoute(item.id)">
                <FolderIcon class="size-5 shrink-0 text-[rgb(var(--md-primary))]" aria-hidden="true" />
                <span :lang="item.locale" dir="auto">{{ item.title }}</span>
                <small>{{ findLocale(item.locale)?.nativeName }}</small>
              </RouterLink>
            </li>
          </ol>
        </section>
      </section>
    </div>
    <WorkspaceNotice v-if="actionError" :text="i18n.t(actionError)" tone="error" />
  </section>
</template>

<style scoped>
.learning { display: grid; gap: 1.35rem; }
.learning-heading { font-size: clamp(1.95rem, 4vw, 3.1rem); line-height: 1.1; font-weight: 730; letter-spacing: -.035em; overflow-wrap: anywhere; }
.learning-breadcrumbs { display: flex; gap: .45rem .65rem; flex-wrap: wrap; align-items: baseline; overflow-wrap: anywhere; }
.learning--opening-canvas { padding: 1rem; }
.learning--canvas { display: flex; flex: 1; flex-direction: column; min-height: 0; gap: 0; }
.learning--canvas > .learning-breadcrumbs { padding: .45rem 1rem; max-height: 4rem; overflow: auto; border-bottom: 1px solid rgb(var(--md-outline-variant)); font-size: .8125rem; }
.learning-home { width: fit-content; color: rgb(var(--md-primary)); font-weight: 650; }
.learning-home-content { display: grid; gap: clamp(1.7rem, 4vw, 3rem); }
.learning-library { display: grid; align-content: start; gap: .85rem; }
.learning-library > h2 { display: flex; align-items: center; min-block-size: 2.75rem; font-size: 1.32rem; font-weight: 680; }
.learning-library section h3 { padding-block-end: .7rem; font-size: 1.25rem; font-weight: 680; }
.learning-library li { border-top: 1px solid rgb(var(--md-outline-variant)); }
.learning-library li a { display: flex; align-items: center; gap: .75rem; padding-block: .95rem; }
.learning-library li small { margin-inline-start: auto; color: rgb(var(--md-on-surface-variant)); }
.learning-library a:hover, .lesson-outline a:hover { color: rgb(var(--md-primary)); }
@media (min-width: 820px) { .learning-home-content { grid-template-columns: minmax(0, 1.55fr) minmax(16rem, 1fr); } }
</style>
