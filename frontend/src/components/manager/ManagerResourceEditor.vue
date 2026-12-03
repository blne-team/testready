<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { draftQuestionLimits, draftQuestionTypes, QuestionType, type DraftQuestion, type ResourceSummary } from '@exameow/shared'
import { manager, type ResourceForm } from '@/api/manager'
import QuestionCard from '@/components/practice/QuestionCard.vue'
import { questionTypeLabels } from '@/config/questionTypes'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import { trueFalseLetter } from '@/utils/trueFalseAnswer'

const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean; initialResource?: string }>()
const emit = defineEmits<{ denied: []; published: []; 'has-published': [value: boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const resources = ref<ResourceSummary[]>([])
const draft = ref<ResourceForm | null>(null)
const saved = ref('')
const preview = ref(!props.canWrite)
const letters = 'ABCDEFGH'.split('')
const publishable = computed(() => draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision &&
  saved.value === JSON.stringify(draft.value))

function addQuestion(): DraftQuestion {
  return { id: crypto.randomUUID(), type: QuestionType.SingleChoice, stem: '', options: ['', ''], answer: 'A', analysis: '' }
}

function newResource() {
  message.value = null
  draft.value = { id: crypto.randomUUID(), collectionId: props.collectionId, title: '', locale: i18n.locale,
    questions: [addQuestion()], revision: null, publishedRevision: null }
  saved.value = ''
  preview.value = false
}

async function load(signal: AbortSignal) {
  resources.value = (await manager(signal).resources(props.collectionId)).resources
  emit('has-published', resources.value.some(resource => resource.publishedRevision !== null))
}

async function open(id: string, signal: AbortSignal) {
  draft.value = (await manager(signal).resource(id)).resource
  saved.value = JSON.stringify(draft.value)
}

function select(id: string) {
  preview.value = !props.canWrite
  return run(signal => open(id, signal))
}

function save() {
  if (!draft.value || !props.canWrite) return
  const resource = draft.value
  return run(async signal => {
    await manager(signal).saveResource(resource)
    await Promise.all([open(resource.id, signal), load(signal)])
  }, 'managerSaved')
}

function publish() {
  const resource = draft.value
  if (!resource || resource.revision === null || !publishable.value || !props.canPublish) return
  const expected = resource.revision
  return run(async signal => {
    await manager(signal).publishResource(resource.id, expected)
    await Promise.all([open(resource.id, signal), load(signal)])
    if (!signal.aborted) emit('published')
  }, 'managerSaved')
}

function hasChoices(type: QuestionType) {
  return type === QuestionType.SingleChoice || type === QuestionType.MultiChoice
}

function setQuestionType(question: DraftQuestion, type: QuestionType) {
  const keepChoices = hasChoices(question.type) && hasChoices(type)
  question.type = type
  if (keepChoices) {
    if (type === QuestionType.SingleChoice) question.answer = question.answer[0] || 'A'
    return
  }
  question.options = hasChoices(type) ? ['', ''] : []
  question.answer = hasChoices(type) ? 'A' : type === QuestionType.TrueFalse ? 'True' : ''
}

function toggleAnswer(question: DraftQuestion, letter: string) {
  const selected = new Set(question.answer)
  if (!selected.delete(letter)) selected.add(letter)
  question.answer = [...selected].sort().join('')
}

function removeOption(question: DraftQuestion) {
  if (question.options.length <= 2) return
  const removedIndex = question.options.length - 1
  question.answer = question.answer.replace(String.fromCharCode(65 + removedIndex), '') || 'A'
  question.options.pop()
}

onMounted(() => run(async signal => {
  await load(signal)
  if (props.initialResource && resources.value.some(resource => resource.id === props.initialResource)) {
    await open(props.initialResource, signal)
  }
}))
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ i18n.t('managerResources') }}</h2>
      <button v-if="canWrite" type="button" class="btn-outlined" :disabled="busy" @click="newResource">{{ i18n.t('managerNewResource') }}</button>
    </div>
    <ul class="divide-y divide-[rgb(var(--md-outline-variant))]">
      <li v-for="row in resources" :key="row.id">
        <button type="button" class="flex w-full justify-between gap-3 py-3 text-start" :disabled="busy" :aria-pressed="draft?.id === row.id" @click="select(row.id)">
          <span class="font-medium">{{ row.title }}</span>
          <span class="text-sm">{{ i18n.t(row.publishedRevision === row.revision ? 'managerPublished' : 'managerDraft') }}</span>
        </button>
      </li>
    </ul>
    <p v-if="message" class="text-sm" role="status">{{ i18n.t(message) }}</p>

    <form v-if="draft" class="workspace-panel workspace-stack" @submit.prevent="save">
      <div class="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label class="grid gap-2 text-sm">
          {{ i18n.t('managerResourceTitle') }}
          <input v-model="draft.title" class="input-outlined" maxlength="150" :readonly="!canWrite" required />
        </label>
        <label class="grid gap-2 text-sm">
          {{ i18n.t('settingsLanguage') }}
          <select v-model="draft.locale" class="input-outlined" :disabled="!canWrite || draft.publishedRevision !== null">
            <option v-for="locale in i18n.supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</option>
          </select>
        </label>
      </div>
      <div v-if="canWrite" class="flex flex-wrap gap-2">
        <button type="button" class="btn-text" @click="preview = !preview">{{ i18n.t(preview ? 'managerEdit' : 'managerPreview') }}</button>
        <button v-if="!preview" type="button" class="btn-outlined" :disabled="busy || draft.questions.length >= 50" @click="draft.questions.push(addQuestion())">{{ i18n.t('managerAddQuestion') }}</button>
      </div>

      <div v-if="preview" class="space-y-3">
        <QuestionCard v-for="(question, index) in draft.questions" :key="question.id"
          :question="question" mode="sequential" hosted-grading
          :question-number="index + 1" :user-answer="question.type === QuestionType.TrueFalse ? trueFalseLetter(question.answer) : question.answer"
          :is-correct="null" :submitted="true" :auto-advancing="false" hide-ai />
      </div>
      <fieldset v-for="(question, index) in preview ? [] : draft.questions" :key="question.id" class="space-y-3 border-t border-[rgb(var(--md-outline-variant))] pt-4">
        <legend class="px-1 text-sm font-semibold">{{ i18n.t('savedProgress', { position: index + 1, total: draft.questions.length }) }}</legend>
        <label class="grid gap-2 text-sm sm:max-w-56">
          {{ i18n.t('tableType') }}
          <select :value="question.type" class="input-outlined"
            @change="setQuestionType(question, ($event.target as HTMLSelectElement).value as QuestionType)">
            <option v-for="type in draftQuestionTypes" :key="type" :value="type">{{ i18n.t(questionTypeLabels[type]) }}</option>
          </select>
        </label>
        <label class="grid gap-2 text-sm">
          {{ i18n.t('managerPrompt') }}
          <textarea v-model="question.stem" rows="2" :maxlength="draftQuestionLimits.stem" required class="input-outlined" />
        </label>
        <div v-if="hasChoices(question.type)" class="grid gap-2 sm:grid-cols-2">
          <label v-for="(_, option) in question.options" :key="option" class="grid gap-1 text-sm">
            {{ i18n.t('managerOption', { letter: 'ABCDEFGH'.charAt(option) }) }}
            <input v-model="question.options[option]" class="input-outlined" :maxlength="draftQuestionLimits.option" required />
          </label>
        </div>
        <div class="flex flex-wrap gap-2">
          <button v-if="hasChoices(question.type)" type="button" class="btn-text" :disabled="busy || question.options.length >= 8" @click="question.options.push('')">{{ i18n.t('managerAddOption') }}</button>
          <button v-if="hasChoices(question.type)" type="button" class="btn-text" :disabled="busy || question.options.length <= 2" @click="removeOption(question)">{{ i18n.t('managerRemoveOption') }}</button>
          <button type="button" class="btn-text" :disabled="busy || draft.questions.length === 1" @click="draft.questions.splice(index, 1)">{{ i18n.t('managerRemoveQuestion') }}</button>
        </div>
        <fieldset v-if="question.type === QuestionType.MultiChoice" class="flex flex-wrap gap-3 text-sm">
          <legend class="mb-2">{{ i18n.t('workspaceCorrectOptions') }}</legend>
          <label v-for="letter in letters.slice(0, question.options.length)" :key="letter" class="flex items-center gap-2">
            <input type="checkbox" :checked="question.answer.includes(letter)" @change="toggleAnswer(question, letter)" />{{ letter }}
          </label>
        </fieldset>
        <label v-else-if="question.type === QuestionType.SingleChoice || question.type === QuestionType.TrueFalse" class="grid gap-2 text-sm sm:max-w-44">
          {{ i18n.t('managerAnswer') }}
          <select v-model="question.answer" class="input-outlined">
            <template v-if="question.type === QuestionType.TrueFalse">
              <option value="True">{{ i18n.t('workspaceTrue') }}</option>
              <option value="False">{{ i18n.t('workspaceFalse') }}</option>
            </template>
            <template v-else><option v-for="letter in letters.slice(0, question.options.length)" :key="letter">{{ letter }}</option></template>
          </select>
        </label>
        <label v-else class="grid gap-2 text-sm">
          {{ i18n.t('practiceReviewCorrectAnswer') }}
          <textarea v-model="question.answer" class="input-outlined" rows="2" :maxlength="draftQuestionLimits.answer" required />
        </label>
        <label class="grid gap-2 text-sm">
          {{ i18n.t('managerExplanation') }}
          <textarea v-model="question.analysis" rows="2" :maxlength="draftQuestionLimits.analysis" class="input-outlined" />
        </label>
      </fieldset>
      <div class="flex flex-wrap gap-2">
        <button v-if="canWrite && !preview" type="submit" class="btn-outlined" :disabled="busy || draft.questions.some(question => !question.answer)">{{ i18n.t('managerSaveDraft') }}</button>
        <button v-if="canPublish" type="button" class="btn-filled" :disabled="busy || !publishable" @click="publish">{{ i18n.t('managerPublishResource') }}</button>
      </div>
    </form>
  </section>
</template>
