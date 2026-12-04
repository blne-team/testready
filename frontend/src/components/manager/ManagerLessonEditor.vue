<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { findLocale, lessonCaptions, lessonLimits, lessonMediaLimits, lessonMediaTypes, parseLessonCaptions, supportedLocales, type CatalogVersion, type LessonReference, type LessonWorkspace, type Locale } from '@exameow/shared'
import { draftLessonMedia, manager, type LessonForm } from '@/api/manager'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import MarkdownText from '@/components/common/MarkdownText.vue'
import LessonText from '@/components/learning/LessonText.vue'
import ManagerTutorGuide from './ManagerTutorGuide.vue'
import ManagerLearningSpaceEditor from './ManagerLearningSpaceEditor.vue'
import LearningSourcePicker from './LearningSourcePicker.vue'
import LessonMediaPlayer from '@/components/learning/LessonMediaPlayer.vue'

const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean; canTest: boolean; refreshToken: number }>()
const emit = defineEmits<{ denied: []; 'has-published': [value: boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const workspace = ref<LessonWorkspace>()
const draft = ref<LessonForm>()
const saved = ref('')
const preview = ref(false)
const captionText = ref('')
const selectedSpace = ref('')
const questions = ref<{ id: string; stem: string }[]>([])
const banks = computed(() => workspace.value?.banks.filter(bank => bank.locale === draft.value?.locale) ?? [])
const bankKey = (bank: CatalogVersion) => JSON.stringify([bank.slug, bank.version, bank.locale])
const staleBank = computed(() => {
  const current = draft.value?.practice
  return !!current && !banks.value.some(bank => bankKey(bank) === bankKey(current))
})
const captionCues = computed(() => draft.value?.media ? parseLessonCaptions(captionText.value, draft.value.media.durationMs) : [])
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value ||
  (!!draft.value?.media && JSON.stringify(captionCues.value) !== JSON.stringify(draft.value.media.cues)))
const canSave = computed(() => draft.value && draft.value.title.trim() && captionCues.value !== null &&
  (draft.value.body.trim() || draft.value.references.length || draft.value.links.length || draft.value.media) &&
  Number.isInteger(draft.value.position) && draft.value.position >= 1 && draft.value.position <= 9999 &&
  draft.value.links.every(link => link.title.trim() && link.url.startsWith('https://')))
const activeLessons = computed(() => workspace.value?.lessons.filter(item => item.spaceId === selectedSpace.value) ?? [])
const availableSource = (ref: LessonReference) => workspace.value?.materials.some(item => item.id === ref.materialId && item.revision === ref.revision)

async function refresh(signal: AbortSignal) {
  const result = await manager(signal).lessons(props.collectionId)
  if (signal.aborted) return
  workspace.value = result
  if (!selectedSpace.value) selectedSpace.value = result.spaces[0]?.id ?? ''
  emit('has-published', result.spaces.some(space => space.parentId === null && space.publishedRevision !== null))
}

onMounted(() => void run(refresh, undefined, 'learningLoadError'))
watch(() => props.refreshToken, () => void run(refresh, undefined, 'learningLoadError'))
watch(selectedSpace, () => {
  draft.value = undefined
  questions.value = []
  preview.value = false
})

function newLesson() {
  const space = workspace.value?.spaces.find(item => item.id === selectedSpace.value)
  if (!space) return
  const locale = space.locale
  const position = Math.max(0, ...activeLessons.value.filter(item => item.locale === locale).map(item => item.position)) + 1
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, spaceId: space.id, revision: null, publishedRevision: null,
    title: '', locale, position, objectives: '', body: '', references: [], links: [], media: null, practice: null,
  }
  captionText.value = ''
  saved.value = ''
  questions.value = []
  preview.value = false
  message.value = null
}

async function open(id: string, signal: AbortSignal) {
  const { lesson } = await manager(signal).lesson(id)
  if (signal.aborted) return
  draft.value = lesson
  captionText.value = lesson.media?.cues.length ? lessonCaptions(lesson.media.cues, true) : ''
  saved.value = JSON.stringify(lesson)
  questions.value = []
  if (lesson.practice) await loadQuestions(lesson.practice, signal)
}

async function loadQuestions(bank: CatalogVersion, signal: AbortSignal) {
  const { questions: result } = await manager(signal).lessonQuestions(props.collectionId, bank)
  if (!signal.aborted) questions.value = result
}

function selectLocale(event: Event) {
  const locale = findLocale((event.target as HTMLSelectElement).value)?.code
  if (!draft.value || !locale) return
  draft.value.locale = locale
  draft.value.practice = null
  questions.value = []
}

function selectBank(event: Event) {
  const selection = (event.target as HTMLSelectElement).value
  if (!draft.value) return
  const bank = banks.value.find(item => bankKey(item) === selection)
  draft.value.practice = bank ? { slug: bank.slug, version: bank.version, locale: bank.locale, questionIds: [] } : null
  questions.value = []
  if (bank) void run(signal => loadQuestions(bank, signal))
}

function save() {
  const lesson = draft.value
  const cues = captionCues.value
  if (!lesson || !canSave.value || !cues) return
  void run(async signal => {
    await manager(signal).saveLesson({ ...lesson, media: lesson.media && { ...lesson.media, cues } })
    await Promise.all([open(lesson.id, signal), refresh(signal)])
  }, 'managerSaved')
}

function readDuration(file: File, signal: AbortSignal) {
  const src = URL.createObjectURL(file)
  const element = document.createElement(file.type === 'video/mp4' ? 'video' : 'audio')
  return new Promise<number>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    element.onloadedmetadata = () => resolve(Math.round(element.duration * 1000))
    element.onerror = () => reject(new Error('Unreadable lesson media'))
    element.preload = 'metadata'
    element.src = src
  }).finally(() => { element.removeAttribute('src'); element.load(); URL.revokeObjectURL(src) })
}

function uploadMedia(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const lesson = draft.value
  if (!file || !lesson || lesson.revision === null || dirty.value) return
  const { id, revision } = lesson
  if (!lessonMediaTypes.some(type => type === file.type) || !file.size || file.size > lessonMediaLimits.bytes) {
    message.value = 'lessonMediaFileError'
    return
  }
  void run(async signal => {
    const duration = await readDuration(file, signal)
    if (!Number.isFinite(duration) || duration <= 0 || duration > lessonMediaLimits.durationMs) {
      message.value = 'lessonMediaFileError'
      return
    }
    await manager(signal).uploadLessonMedia(id, revision, duration, file)
    await Promise.all([open(id, signal), refresh(signal)])
  }, undefined, 'lessonMediaUploadError')
}

async function importCaptions(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const lesson = draft.value
  if (!file || !lesson?.media) return
  if (file.size > lessonMediaLimits.textChars * 4) { message.value = 'lessonMediaCaptionsError'; return }
  const value = await file.text()
  if (draft.value === lesson) captionText.value = value
}

function status(action: 'publish' | 'withdraw') {
  const lesson = draft.value
  if (!lesson || lesson.revision === null) return
  const { id, revision } = lesson
  void run(async signal => {
    await manager(signal).lessonStatus(id, revision, action)
    if (action === 'withdraw' && dirty.value) {
      lesson.publishedRevision = null
      saved.value = JSON.stringify({ ...JSON.parse(saved.value), publishedRevision: null })
      await refresh(signal)
    } else {
      await Promise.all([open(id, signal), refresh(signal)])
    }
  }, action === 'publish' ? 'managerPublished' : 'lessonWithdrawn')
}

const localeLabel = (locale: Locale) => findLocale(locale)?.nativeName
</script>

<template>
  <div class="workspace-stack min-w-0 grid-cols-1">
    <ManagerLearningSpaceEditor v-if="workspace" v-model:selected="selectedSpace" :workspace="workspace" :collection-id="collectionId"
      :can-write="canWrite" :can-publish="canPublish" :refresh="refresh" @denied="emit('denied')" />
    <section class="workspace-panel workspace-stack min-w-0 grid-cols-1">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="workspace-panel-title">{{ i18n.t('lessonOutline') }}</h2>
        <button v-if="canWrite && selectedSpace" type="button" class="btn-outlined" :disabled="busy" @click="newLesson">{{ i18n.t('lessonNew') }}</button>
      </div>
      <ul v-if="activeLessons.length" class="workspace-result-list">
        <li v-for="item in activeLessons" :key="item.id">
          <button type="button" class="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-start"
            :class="item.id === draft?.id ? 'bg-[rgb(var(--md-primary-container))]' : 'hover:bg-[rgb(var(--md-surface-container-low))]'"
            :disabled="busy" :aria-pressed="item.id === draft?.id" @click="preview = false; run(signal => open(item.id, signal))">
            <span>{{ item.title }}</span>
            <small>{{ localeLabel(item.locale) }} · {{ i18n.t(item.publishedRevision === null ? 'managerDraft' : item.publishedRevision === item.revision ? 'managerPublished' : 'materialChanges') }}</small>
          </button>
        </li>
      </ul>
      <p v-else-if="workspace" class="text-sm">{{ i18n.t(selectedSpace ? 'learningEmpty' : 'learningCreateFirstSpace') }}</p>
      <div v-else-if="!busy"><button type="button" class="btn-outlined" @click="run(refresh)">{{ i18n.t('savedRetry') }}</button></div>

      <form v-if="draft" class="workspace-stack min-w-0 grid-cols-1" @submit.prevent="save">
        <fieldset class="workspace-stack min-w-0 grid-cols-1" :disabled="busy || !canWrite">
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
            {{ i18n.t('lessonTitleField') }}
            <input v-model="draft.title" class="input-outlined min-w-0 max-w-full" required :maxlength="lessonLimits.title" />
          </label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
              {{ i18n.t('materialLanguage') }}
              <select :value="draft.locale" class="input-outlined min-w-0 max-w-full" @change="selectLocale">
                <option v-for="locale in supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</option>
              </select>
            </label>
            <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
              {{ i18n.t('lessonOrder') }}
              <input v-model.number="draft.position" class="input-outlined min-w-0 max-w-full" type="number" required min="1" max="9999" />
            </label>
          </div>
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
            {{ i18n.t('lessonObjectives') }}
            <textarea v-model="draft.objectives" class="input-outlined min-w-0 max-w-full" rows="2" :maxlength="lessonLimits.objectives" />
          </label>
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
            {{ i18n.t('lessonBody') }}
            <textarea v-model="draft.body" class="input-outlined min-w-0 max-w-full" rows="9" :maxlength="lessonLimits.body" />
          </label>
          <section class="grid min-w-0 gap-2 text-sm">
            <h3 class="font-semibold">{{ i18n.t('lessonMedia') }}</h3>
            <label class="grid min-w-0 gap-1">
              {{ i18n.t(draft.media ? 'lessonReplaceMedia' : 'lessonUploadMedia') }}
              <input class="max-w-full" type="file" accept="video/mp4,audio/mpeg" :disabled="draft.revision === null || dirty" @change="uploadMedia" />
            </label>
            <p class="workspace-hint">{{ i18n.t(draft.revision === null || dirty ? 'lessonMediaSaveFirst' : 'lessonMediaFormats') }}</p>
            <template v-if="draft.media">
              <label class="grid min-w-0 gap-1">{{ i18n.t('lessonImportCaptions') }}
                <input class="max-w-full" type="file" accept=".vtt,text/vtt" @change="importCaptions" />
              </label>
              <label class="grid min-w-0 gap-1">{{ i18n.t('lessonCaptionText') }}
                <textarea v-model="captionText" class="input-outlined min-w-0 max-w-full" dir="auto" rows="5" spellcheck="false" :aria-invalid="captionCues === null" />
              </label>
              <p v-if="captionCues === null" role="alert" class="text-[rgb(var(--md-error))]">{{ i18n.t('lessonMediaCaptionsError') }}</p>
              <p v-else class="workspace-hint">{{ i18n.t('lessonMediaCaptionsHelp') }}</p>
              <button type="button" class="btn-text justify-self-start" @click="draft.media = null; captionText = ''">{{ i18n.t('lessonRemoveMedia') }}</button>
            </template>
          </section>
          <LearningSourcePicker :key="draft.id" v-model="draft.references" :materials="workspace?.materials ?? []" />
          <div class="workspace-stack min-w-0 grid-cols-1">
            <h3 class="font-semibold">{{ i18n.t('lessonLinks') }}</h3>
            <div v-for="(link, index) in draft.links" :key="index" class="grid items-end gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
              <label class="grid gap-1 text-sm">{{ i18n.t('lessonLinkTitle') }}
                <input v-model="link.title" class="input-outlined min-w-0 max-w-full" required :maxlength="lessonLimits.title" />
              </label>
              <label class="grid gap-1 text-sm">{{ i18n.t('materialUrl') }}
                <input v-model="link.url" class="input-outlined min-w-0 max-w-full" required type="url" :maxlength="lessonLimits.url" />
              </label>
              <button type="button" class="btn-text" @click="draft.links.splice(index, 1)">{{ i18n.t('lessonRemove') }}</button>
            </div>
            <div><button type="button" class="btn-outlined" :disabled="draft.links.length >= lessonLimits.links"
              @click="draft.links.push({ title: '', url: '' })">{{ i18n.t('lessonAddLink') }}</button></div>
          </div>
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
            {{ i18n.t('lessonPracticeSet') }}
            <select :value="draft.practice ? bankKey(draft.practice) : ''" class="input-outlined min-w-0 max-w-full" @change="selectBank">
              <option value="">{{ i18n.t('lessonNoPracticeSet') }}</option>
              <option v-if="draft.practice && staleBank" :value="bankKey(draft.practice)">
                {{ draft.practice.slug }} · {{ draft.practice.version }}
              </option>
              <option v-for="bank in banks" :key="bankKey(bank)" :value="bankKey(bank)">{{ bank.title }}</option>
            </select>
          </label>
          <p v-if="staleBank" class="workspace-hint">{{ i18n.t('lessonPracticeChanged') }}</p>
          <details v-if="draft.practice && questions.length" class="rounded-lg border border-[rgb(var(--md-outline-variant))] p-3">
            <summary class="cursor-pointer font-semibold">{{ i18n.t('lessonQuestionLinks') }}</summary>
            <p class="my-2 text-sm">{{ i18n.t('lessonQuestionHelp') }}</p>
            <div class="max-h-72 divide-y divide-[rgb(var(--md-outline-variant))] overflow-y-auto">
              <label v-for="question in questions" :key="question.id" class="flex items-start gap-2 py-2 text-sm">
                <input v-model="draft.practice.questionIds" type="checkbox" :value="question.id" class="mt-1" />
                <MarkdownText :text="question.stem" />
              </label>
            </div>
          </details>
        </fieldset>
        <div class="workspace-actions">
          <button v-if="canWrite" type="submit" class="btn-outlined" :disabled="busy || !canSave || !dirty">{{ i18n.t('lessonSave') }}</button>
          <button type="button" class="btn-text" :aria-expanded="preview" @click="preview = !preview">{{ i18n.t('lessonPreview') }}</button>
          <button v-if="canPublish && draft.revision !== null && draft.publishedRevision !== draft.revision" type="button" class="btn-filled"
            :disabled="busy || dirty || staleBank || (draft.media && !draft.media.cues.length) || draft.references.some(ref => !availableSource(ref))" @click="status('publish')">{{ i18n.t('lessonPublish') }}</button>
          <button v-if="canPublish && draft.publishedRevision !== null" type="button" class="btn-text" :disabled="busy"
            @click="status('withdraw')">{{ i18n.t('lessonWithdraw') }}</button>
        </div>
      </form>
      <article v-if="preview && draft" class="rounded-lg border border-[rgb(var(--md-outline-variant))] p-4 sm:p-6" :lang="draft.locale" dir="auto">
        <h3 class="text-title-lg font-semibold">{{ draft.title }}</h3>
        <LessonMediaPlayer v-if="draft.media" :key="draft.media.id" :media="{ ...draft.media, cues: captionCues ?? draft.media.cues }"
          :src="draftLessonMedia(draft.id, draft.media.id)" :title="draft.title" :locale="draft.locale" />
        <LessonText :objectives="draft.objectives" :body="draft.body" />
      </article>
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" />
    </section>
    <ManagerTutorGuide v-if="workspace" :guide="workspace.guide" :collection-id="collectionId" :can-write="canWrite"
      :can-publish="canPublish" :can-test="canTest" :refresh="refresh" @denied="emit('denied')" />
  </div>
</template>
