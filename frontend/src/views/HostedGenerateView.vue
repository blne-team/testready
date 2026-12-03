<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { DocumentTextIcon, SparklesIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { canManageContent, Difficulty, draftQuestionTypes, hasPermission, learningToolLimits, QuestionType, type DraftGenerationInput, type DraftQuestion, type HostedAccount, type Locale, type ManagedCollection } from '@exameow/shared'
import { learningTools } from '@/api/learningTools'
import { manager } from '@/api/manager'
import FileDropZone from '@/components/generate/FileDropZone.vue'
import GenerationQuestionTypes from '@/components/generate/GenerationQuestionTypes.vue'
import GenerationSelectors from '@/components/generate/GenerationSelectors.vue'
import QuestionTable from '@/components/preview/QuestionTable.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const source = ref('')
const sourceName = ref('')
const typeCounts = ref<DraftGenerationInput['typeCounts']>({ [QuestionType.SingleChoice]: 4 })
const selectedTypes = computed(() => draftQuestionTypes.filter(type => type in typeCounts.value))
const totalQuestions = computed(() => Object.values(typeCounts.value).reduce((total, count) => total + count, 0))
const difficulty = ref(Difficulty.Medium)
const outputLocale = ref<Locale>()
const language = computed<Locale>({
  get: () => outputLocale.value ?? i18n.locale,
  set: value => { outputLocale.value = value },
})
const fileInput = ref<HTMLInputElement>()
const dragging = ref(false)
const editingSource = ref(false)
const generation = ref<{ locale: Locale; requested: number; questions: DraftQuestion[] } | null>(null)
const collections = ref<ManagedCollection[]>([])
const collectionId = ref('')
const draftTitle = ref('')
const phase = ref<'reading' | 'generating' | 'saving' | null>(null)
const canGenerate = computed(() => hasPermission(props.account, 'generate.run'))
const canSave = computed(() => canManageContent(props.account, 'content.write'))
const validInput = computed(() => source.value.trim().length > 0 && source.value.length <= learningToolLimits.sourceChars &&
  totalQuestions.value >= 1 && totalQuestions.value <= learningToolLimits.questions &&
  Object.values(typeCounts.value).every(count => Number.isSafeInteger(count) && count > 0))

function toggleType(type: QuestionType) {
  if (Object.hasOwn(typeCounts.value, type)) delete typeCounts.value[type]
  else typeCounts.value[type] = 1
}

function setCount(type: QuestionType, count: number) {
  typeCounts.value[type] = count
}

function loadCollections() {
  if (canSave.value) return run(async signal => {
    collections.value = (await manager(signal).workspace()).collections.filter(collection => canManageContent(props.account, 'content.write', collection.id))
  })
}
onMounted(loadCollections)

function importFile(file: File | undefined) {
  if (!file || busy.value) return
  if (file.size > 8 * 1024 * 1024) {
    message.value = 'workspaceFileLarge'
    return
  }
  phase.value = 'reading'
  void run(async signal => {
    const { parseBrowserFile } = await import('@/utils/documentText')
    const contents = await parseBrowserFile(file).catch(() => '')
    if (signal.aborted) return
    if (!contents.trim() || contents.length > learningToolLimits.sourceChars) {
      message.value = contents.trim() ? 'workspaceSourceTooLong' : 'workspaceFileUnreadable'
      return
    }
    source.value = contents
    sourceName.value = file.name.slice(0, 150)
    editingSource.value = false
  }).finally(() => { phase.value = null })
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  importFile(input.files?.[0])
  input.value = ''
}

function dropFile(event: DragEvent) {
  dragging.value = false
  importFile(event.dataTransfer?.files[0])
}

function clearSource() {
  source.value = ''
  sourceName.value = ''
  editingSource.value = false
}

function generate() {
  if (busy.value || !validInput.value || !canGenerate.value) return
  const requested = totalQuestions.value
  const request = { source: source.value.trim(), sourceName: sourceName.value, typeCounts: { ...typeCounts.value }, locale: language.value, difficulty: difficulty.value }
  phase.value = 'generating'
  void run(async signal => {
    const result = await learningTools.generate(request, signal)
    if (signal.aborted) return
    generation.value = { locale: request.locale, requested, questions: result.questions }
    draftTitle.value = request.sourceName.replace(/\.[^.]+$/, '')
  }).finally(() => { phase.value = null })
}

function saveDraft() {
  const output = generation.value
  if (busy.value || !output || !canSave.value || !collectionId.value || !draftTitle.value.trim()) return
  const draft = { id: crypto.randomUUID(), collectionId: collectionId.value, title: draftTitle.value.trim(),
    locale: output.locale, questions: output.questions, revision: null, publishedRevision: null }
  phase.value = 'saving'
  void run(async signal => {
    await manager(signal).saveResource(draft)
    if (!signal.aborted) await router.push({ name: 'manager', query: { collection: draft.collectionId, resource: draft.id } })
  }).finally(() => { phase.value = null })
}
</script>

<template>
  <section>
    <h1 class="mb-1 text-display-sm">{{ i18n.t('genTitle') }}</h1>
    <p class="mb-6 text-body-lg" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genSubtitle') }}</p>
    <WorkspaceNotice v-if="!canGenerate" :text="i18n.t('workspaceActionDenied')" />
    <form v-else @submit.prevent="generate">
      <div class="mb-6 grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
        <div class="card-outlined flex min-h-[180px] min-w-0 flex-col justify-center p-3 sm:min-h-[240px] sm:p-4"
          @dragover.prevent="dragging = !busy" @dragleave="dragging = false" @drop.prevent="dropFile">
          <FileDropZone v-if="!sourceName && !editingSource" :dragging="dragging" :disabled="busy" @click="fileInput?.click()">
            <span class="mt-1.5 block text-body-sm" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('workspaceUploadFormats') }}</span>
          </FileDropZone>
          <input ref="fileInput" type="file" class="hidden" accept=".txt,.md,.csv,.html,.htm,.pdf,.docx,.xlsx,.xls,.xlsm,.pptx,.odt,.ods,.epub"
            :aria-label="i18n.t('workspaceUpload')" :disabled="busy" @change="selectFile" />
          <div v-if="sourceName" class="flex items-center gap-3 rounded-2xl border border-[rgb(var(--md-outline-variant)/0.3)] bg-[rgb(var(--md-surface-container))] px-3.5 py-2.5">
            <DocumentTextIcon class="size-4 shrink-0 text-[rgb(var(--md-primary))]" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate text-sm font-medium" :title="sourceName">{{ sourceName }}</span>
            <button class="btn-icon !size-8" type="button" :aria-label="i18n.t('practiceClear')" :disabled="busy" @click="clearSource">
              <XMarkIcon class="size-4" aria-hidden="true" />
            </button>
          </div>
          <label v-if="editingSource" class="grid gap-2 text-label-md font-semibold" :class="{ 'mt-4': sourceName }">
            {{ i18n.t('workspaceSourceText') }}
            <textarea v-model="source" class="input-outlined resize-y !rounded-xl font-normal" rows="5" :maxlength="learningToolLimits.sourceChars"
              :placeholder="i18n.t('workspaceSourcePlaceholder')" :disabled="busy" required aria-describedby="source-count" />
            <span id="source-count" class="tabular-nums text-body-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('workspaceSourceLimit', { used: source.length, limit: learningToolLimits.sourceChars }) }}</span>
          </label>
          <div class="mt-2 flex flex-wrap justify-center gap-2">
            <button v-if="!editingSource" class="btn-text" type="button" :disabled="busy" @click="editingSource = true">
              {{ i18n.t(sourceName ? 'workspaceEditSource' : 'workspacePasteSource') }}
            </button>
            <button v-if="sourceName || editingSource" class="btn-text" type="button" :disabled="busy" @click="fileInput?.click()">{{ i18n.t('genSelectFile') }}</button>
            <button v-if="editingSource" class="btn-text" type="button" :disabled="busy" @click="clearSource">{{ i18n.t('practiceClear') }}</button>
          </div>
        </div>
        <section class="card-filled min-w-0 border border-[rgb(var(--md-outline-variant)/0.3)] p-5 shadow-sm sm:p-6">
          <GenerationQuestionTypes :selected="selectedTypes" :counts="typeCounts" :max="learningToolLimits.questions" :disabled="busy"
            @toggle="toggleType" @count="setCount" />
          <p class="mt-2 text-body-sm" :class="totalQuestions > learningToolLimits.questions ? 'text-[rgb(var(--md-error))]' : 'text-[rgb(var(--md-on-surface-variant))]'">
            {{ i18n.t('workspaceQuestionLimit', { limit: learningToolLimits.questions }) }}
          </p>
          <div class="divider my-5" />
          <GenerationSelectors v-model:difficulty="difficulty" v-model:language="language" :disabled="busy"
            :languages="i18n.supportedLocales.map(locale => ({ value: locale.code, label: locale.nativeName }))" />
        </section>
      </div>
      <div class="flex flex-col items-center gap-3">
        <button class="btn-filled !h-12 !px-10 text-base" type="submit" :disabled="busy || !validInput" aria-describedby="source-processing">
          <SparklesIcon class="size-5" aria-hidden="true" />{{ i18n.t('genGenerateBtn') }}
        </button>
        <p id="source-processing" class="max-w-xl text-center text-body-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('workspaceAIData') }}</p>
      </div>
    </form>

    <div v-if="phase" class="card-filled mt-6 p-5" role="status">
      <p class="mb-3 text-title-sm">{{ i18n.t(phase === 'reading' ? 'workspaceReadingFile' : phase === 'generating' ? 'genGenerating' : 'savedSaving') }}</p>
      <div class="progress-indeterminate" aria-hidden="true" />
    </div>
    <WorkspaceNotice v-if="message" class="mt-6" tone="error" :text="i18n.t(message)" />
    <section v-if="generation" class="mt-6 space-y-4">
      <div>
        <h2 class="text-title-lg">{{ i18n.t('previewQuestionCount', { n: generation.questions.length }) }}</h2>
        <p class="mt-1 text-body-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('workspaceDraftReview') }}</p>
      </div>
      <WorkspaceNotice v-if="generation.questions.length < generation.requested"
        :text="i18n.t('workspaceGenerationShort', { actual: generation.questions.length, expected: generation.requested })" />
      <QuestionTable :questions="generation.questions" :question-language="generation.locale" />
      <form v-if="canSave && collections.length" class="workspace-panel workspace-stack" @submit.prevent="saveDraft">
        <h3 class="workspace-panel-title">{{ i18n.t('workspaceSaveDraft') }}</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="workspace-field">
            {{ i18n.t('managerResourceTitle') }}
            <input v-model="draftTitle" class="input-outlined" required maxlength="150" :disabled="busy" />
          </label>
          <label class="workspace-field">
            {{ i18n.t('workspaceCollection') }}
            <select v-model="collectionId" class="input-outlined" required :disabled="busy">
              <option value="" disabled>{{ i18n.t('workspaceChooseCollection') }}</option>
              <option v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</option>
            </select>
          </label>
        </div>
        <div><button class="btn-filled" type="submit" :disabled="busy || !collectionId || !draftTitle.trim()">{{ i18n.t('managerSaveDraft') }}</button></div>
      </form>
      <WorkspaceNotice v-else-if="canSave" :text="i18n.t('workspaceCreateCollection')">
        <RouterLink class="btn-outlined" to="/manager">{{ i18n.t('managerCollections') }}</RouterLink>
      </WorkspaceNotice>
    </section>
  </section>
</template>
