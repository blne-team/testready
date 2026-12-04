<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRightIcon, ArrowUpTrayIcon, DocumentTextIcon, PlusIcon, RectangleGroupIcon } from '@heroicons/vue/24/outline'
import { personalLearningLimits, studyMaterialLimits, type LearningCollection, type PersonalSpace } from '@exameow/shared'
import { HostedRequestError } from '@/api/hosted'
import { personalLearning, personalCanvasRoute } from '@/api/personalLearning'
import LearningSessions from './LearningSessions.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ space: PersonalSpace; catalog: LearningCollection[]; canAsk: boolean; reload: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const router = useRouter()
const route = useRoute()
const tutor = ref<InstanceType<typeof LearningSessions>>()
const sessions = ref(!!route.query.session)
watch([sessions, tutor], ([active, workspace]) => {
  if (active) workspace?.show(null)
})
watch(() => route.query.session, id => { if (id) sessions.value = true })
const { busy, message, run } = useManagerTask(error => emit('denied', error))
const sourceInput = ref<HTMLInputElement>()
const topicChoice = ref('')
const pasted = ref('')
const pasteTitle = ref('')
const confirmRemove = ref<string>()
let pendingCanvas: string | undefined
let pendingPaste: string | undefined
const topics = computed(() => props.catalog.flatMap(collection => collection.spaces.map(topic => ({ ...topic, collection: collection.title }))))
const availableTopics = computed(() => topics.value.filter(topic => !props.space.topicIds.includes(topic.id)))
const attached = computed(() => props.space.topicIds.map(id => ({ id, topic: topics.value.find(topic => topic.id === id) })))

function createCanvas() {
  pendingCanvas ??= crypto.randomUUID()
  const id = pendingCanvas
  void run(async signal => {
    await personalLearning.createCanvas(props.space.id, id, i18n.t('personalUntitledCanvas'), signal)
    if (!signal.aborted) await router.push(personalCanvasRoute(props.space.id, id))
  }, undefined, 'personalCanvasCreateError')
}

function linkTopic(link: boolean, id = topicChoice.value) {
  if (!id) return
  void run(async signal => {
    try {
      await personalLearning.linkTopic(props.space.id, id, link, signal)
    } catch (error) {
      if (error instanceof HostedRequestError && error.status === 409) {
        message.value = 'personalTopicLimit'
        return
      }
      throw error
    }
    topicChoice.value = ''
    await props.reload(signal)
  }, undefined, 'personalTopicError')
}

async function storeSource(id: string, title: string, sections: { locator: string; text: string }[], signal: AbortSignal) {
  if (!sections.length) {
    message.value = 'workspaceFileUnreadable'
    return false
  }
  if (sections.length > studyMaterialLimits.sections || sections.reduce((sum, section) => sum + section.text.length, 0) > studyMaterialLimits.text) {
    message.value = 'materialTooLong'
    return false
  }
  try {
    await personalLearning.addSource(props.space.id, id, title, sections, signal)
  } catch (error) {
    if (error instanceof HostedRequestError && error.status === 409) {
      message.value = 'personalSourceLimit'
      return false
    }
    throw error
  }
  await props.reload(signal)
  return true
}

function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 8 * 1024 * 1024) {
    message.value = 'workspaceFileLarge'
    return
  }
  void run(async signal => {
    let sections: { locator: string; text: string }[]
    try {
      if (/\.pdf$/i.test(file.name)) {
        const { extractPdfPages } = await import('@/utils/pdfText')
        sections = (await extractPdfPages(file, signal)).map(page => ({ locator: i18n.t('materialPage', { n: page.number }), text: page.text.trim() }))
      } else {
        const { parseBrowserFile } = await import('@/utils/documentText')
        sections = [{ locator: '', text: (await parseBrowserFile(file)).trim() }]
      }
    } catch (error) {
      if (!signal.aborted) message.value = 'workspaceFileUnreadable'
      return
    }
    if (signal.aborted) return
    const title = (file.name.replace(/\.[^.]+$/, '').trim() || file.name).slice(0, studyMaterialLimits.title)
    await storeSource(crypto.randomUUID(), title, sections.filter(section => section.text), signal)
  }, undefined, 'personalSourceError')
}

function addPaste() {
  const title = pasteTitle.value.trim()
  const text = pasted.value.trim()
  if (!title || !text) return
  pendingPaste ??= crypto.randomUUID()
  const id = pendingPaste
  void run(async signal => {
    if (await storeSource(id, title, [{ locator: '', text }], signal)) {
      pasteTitle.value = ''
      pasted.value = ''
      pendingPaste = undefined
    }
  }, undefined, 'personalSourceError')
}

function removeSource(id: string) {
  void run(async signal => {
    await personalLearning.removeSource(props.space.id, id, signal)
    confirmRemove.value = undefined
    await props.reload(signal)
  }, undefined, 'personalSourceError')
}
</script>

<template>
  <article class="personal-space">
    <h1 dir="auto">{{ space.title }}</h1>
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
    <div class="flex flex-wrap gap-2 mb-4">
      <button type="button" class="btn-outlined" :aria-pressed="sessions" @click="sessions = true">{{ i18n.t('learningSessions') }}</button>
      <button type="button" class="btn-outlined" :aria-pressed="!sessions" @click="tutor?.close(false); sessions = false">{{ i18n.t('personalCanvases') }} · {{ i18n.t('learningSources') }}</button>
    </div>
    <section v-if="sessions" :aria-label="i18n.t('learningSessions')">
      <button v-if="canAsk" type="button" class="btn-filled mb-4" :disabled="tutor?.busy" @click="tutor?.startNew()">
        <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('learningNewSession') }}
      </button>
      <p v-else class="space-empty">{{ i18n.t('learningStudyDenied') }}</p>
      <LearningSessions ref="tutor" :space="{ kind: 'personal', id: space.id }" :can-ask="canAsk" @denied="emit('denied', $event)" />
    </section>
    <div v-else class="space-columns">
      <section aria-labelledby="space-canvases">
        <header>
          <h2 id="space-canvases">{{ i18n.t('personalCanvases') }}</h2>
          <button type="button" class="btn-filled" :disabled="busy" @click="createCanvas"><PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('personalNewCanvas') }}</button>
        </header>
        <ul v-if="space.canvases.length" class="space-list">
          <li v-for="canvas in space.canvases" :key="canvas.id">
            <RouterLink :to="personalCanvasRoute(space.id, canvas.id)" class="canvas-link">
              <RectangleGroupIcon class="size-5 shrink-0" aria-hidden="true" />
              <span><strong dir="auto">{{ canvas.title }}</strong><small v-if="canvas.goal" dir="auto">{{ canvas.goal }}</small></span>
              <ArrowRightIcon class="size-4 shrink-0" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
        <p v-else class="space-empty">{{ i18n.t('personalCanvasesEmpty') }}</p>
      </section>
      <section aria-labelledby="space-sources">
        <header>
          <h2 id="space-sources">{{ i18n.t('learningSources') }}</h2>
          <button type="button" class="btn-outlined" :disabled="busy" @click="sourceInput?.click()"><ArrowUpTrayIcon class="size-4" aria-hidden="true" />{{ i18n.t('personalUpload') }}</button>
          <input ref="sourceInput" type="file" hidden accept=".pdf,.txt,.md,.csv,.html,.htm,.docx,.pptx,.xlsx,.xls,.ods,.odt,.epub" @change="upload" />
        </header>
        <ul v-if="space.sources.length" class="space-list">
          <li v-for="source in space.sources" :key="source.id" class="source-row">
            <DocumentTextIcon class="size-5 shrink-0" aria-hidden="true" />
            <details class="source-file">
              <summary dir="auto">{{ source.title }}</summary>
              <ul>
                <li v-for="(locator, index) in source.locators" :key="index">
                  <a :href="personalLearning.sourceUrl(space.id, source.id, index)" target="_blank" rel="noopener noreferrer">{{ locator || i18n.t('personalReadSource') }}</a>
                </li>
              </ul>
            </details>
            <div v-if="confirmRemove === source.id" class="source-actions">
              <button type="button" class="btn-text" :disabled="busy" @click="removeSource(source.id)">{{ i18n.t('personalConfirmRemove') }}</button>
              <button type="button" class="btn-text" @click="confirmRemove = undefined">{{ i18n.t('practiceCancel') }}</button>
            </div>
            <button v-else type="button" class="btn-text" :disabled="busy" :aria-label="i18n.t('personalRemoveNamed', { title: source.title })" @click="confirmRemove = source.id">{{ i18n.t('personalRemoveSource') }}</button>
          </li>
        </ul>
        <p v-else class="space-empty">{{ i18n.t('personalSourcesEmpty') }}</p>
        <details class="paste-source">
          <summary>{{ i18n.t('personalPaste') }}</summary>
          <form class="source-form" @submit.prevent="addPaste">
            <label for="my-source-title">{{ i18n.t('personalSourceTitle') }}</label>
            <input id="my-source-title" v-model="pasteTitle" class="input-outlined" type="text" dir="auto" required :maxlength="studyMaterialLimits.title" />
            <label for="my-source-text">{{ i18n.t('personalSourceText') }}</label>
            <textarea id="my-source-text" v-model="pasted" class="input-outlined" rows="4" dir="auto" required :maxlength="studyMaterialLimits.text" />
            <button type="submit" class="btn-outlined" :disabled="busy || !pasted.trim() || !pasteTitle.trim()">{{ i18n.t('personalAddSource') }}</button>
          </form>
        </details>
        <section class="linked-topics" aria-labelledby="linked-topics-heading">
          <h3 id="linked-topics-heading">{{ i18n.t('personalLinkedTopics') }}</h3>
          <ul v-if="attached.length" class="space-list">
            <li v-for="item in attached" :key="item.id" class="topic-row">
              <RouterLink v-if="item.topic" :to="{ name: 'learning-space', params: { spaceId: item.id } }" :lang="item.topic.locale" dir="auto">{{ item.topic.title }}</RouterLink>
              <span v-else>{{ i18n.t('learningSpaceUnavailable') }}</span>
              <button class="btn-text" type="button" :disabled="busy" :aria-label="item.topic ? i18n.t('personalUnlinkNamed', { title: item.topic.title }) : undefined" @click="linkTopic(false, item.id)">{{ i18n.t('personalUnlink') }}</button>
            </li>
          </ul>
          <form v-if="availableTopics.length" class="attach-topic" @submit.prevent="linkTopic(true)">
            <label for="my-space-topic" class="sr-only">{{ i18n.t('personalChooseTopic') }}</label>
            <select id="my-space-topic" v-model="topicChoice" class="input-outlined min-w-0">
              <option value="">{{ i18n.t('personalChooseTopic') }}</option>
              <option v-for="topic in availableTopics" :key="topic.id" :value="topic.id" :lang="topic.locale">{{ topic.collection }} / {{ topic.title }}</option>
            </select>
            <button type="submit" class="btn-outlined" :disabled="busy || !topicChoice">{{ i18n.t('personalLinkTopic') }}</button>
          </form>
          <p v-else-if="!attached.length" class="space-empty">{{ i18n.t('personalTopicsEmpty') }}</p>
        </section>
      </section>
    </div>
  </article>
</template>

<style scoped>
.personal-space { display: grid; gap: 1.35rem; }
.personal-space h1 { font-size: clamp(1.85rem, 4vw, 3rem); line-height: 1.1; font-weight: 720; letter-spacing: -.03em; overflow-wrap: anywhere; }
.space-columns { display: grid; gap: clamp(1.4rem, 4vw, 3rem); }
.space-columns > section { min-width: 0; }
.space-columns header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .65rem; margin-block-end: .6rem; }
.space-columns h2 { font-size: 1.2rem; font-weight: 680; }
.space-columns header button { display: inline-flex; align-items: center; gap: .4rem; }
.space-list { border-block-end: 1px solid rgb(var(--md-outline-variant)); }
.space-list li, .space-empty { border-block-start: 1px solid rgb(var(--md-outline-variant)); }
.space-empty { padding-block: .8rem; color: rgb(var(--md-on-surface-variant)); }
.canvas-link, .source-row, .topic-row { display: flex; align-items: center; gap: .55rem; min-width: 0; padding-block: .65rem; }
.canvas-link, .topic-row a, .source-file a { color: rgb(var(--md-primary)); }
.canvas-link:hover strong, .topic-row a:hover, .source-file a:hover { text-decoration: underline; }
.canvas-link span, .source-file, .topic-row > :first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.canvas-link strong, .canvas-link small { display: block; }
.canvas-link small { margin-block-start: .15rem; color: rgb(var(--md-on-surface-variant)); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.source-file summary, .paste-source summary { cursor: pointer; font-weight: 620; }
.source-file ul { margin-block-start: .35rem; max-block-size: 12rem; overflow: auto; }
.source-file li { padding-block: .2rem; border: 0; font-size: .875rem; }
.source-actions { display: flex; flex-wrap: wrap; }
.linked-topics { margin-block-start: 1.25rem; }
.linked-topics h3 { font-weight: 680; margin-block-end: .45rem; }
.attach-topic { display: flex; gap: .45rem; margin-block-start: .65rem; }
.attach-topic select { flex: 1; }
.paste-source { margin-block-start: .8rem; }
.source-form { display: grid; gap: .35rem; margin-block-start: .6rem; }
.source-form label { font-size: .875rem; }
.source-form button { justify-self: start; }
@media (min-width: 760px) { .space-columns { grid-template-columns: minmax(0, 1.55fr) minmax(16rem, 1fr); } }
</style>
