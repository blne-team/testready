<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, onMounted, ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { Sparkles } from '@lucide/vue'
import { canManageContent, Difficulty, documentReadBytes, hasPermission, learningToolLimits, newId, practiceSetLimits, QuestionType, type DraftGenerationInput, type ManagedCollection, type Question } from '@testready/shared'
import { generateApi } from './api'
import GenerationQuestionTypes from './GenerationQuestionTypes.vue'
import GenerationDifficulty from './GenerationDifficulty.vue'
import GenerationSource from './GenerationSource.vue'
import { parseBrowserFile } from '@/ui/documentText'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect } from '@/ui/components/native-select'
import { Separator } from '@/ui/components/separator'
import { Spinner } from '@/ui/components/spinner'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

/**
 * Generates practice questions from a document or pasted text, then lets content editors save them as a draft in a
 * collection they can edit. Documents are read in the browser; only the extracted text is sent.
 */
const account = useSignedInAccount()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const { busy, message, run } = useRequestTask()
const source = ref('')
const sourceName = ref('')
const editingSource = ref(false)
const typeCounts = ref<DraftGenerationInput['typeCounts']>({ [QuestionType.SingleChoice]: 4 })
const totalQuestions = computed(() => Object.values(typeCounts.value).reduce((total, count) => total + count, 0))
const difficulty = ref(Difficulty.Medium)
const generation = ref<{ requested: number; questions: Question[] } | null>(null)
const collections = ref<ManagedCollection[]>([])
const collectionId = ref('')
const draftTitle = ref('')
const phase = ref<'reading' | 'generating' | 'saving' | null>(null)
const canGenerate = computed(() => hasPermission(account.value, 'generate.run'))
const canSave = computed(() => canManageContent(account.value, 'content.write'))
const validInput = computed(() => source.value.trim().length > 0 && source.value.length <= learningToolLimits.sourceChars &&
  totalQuestions.value >= 1 && totalQuestions.value <= learningToolLimits.questions &&
  Object.values(typeCounts.value).every(count => Number.isSafeInteger(count) && count > 0))

function loadCollections() {
  if (canSave.value) return run(async signal => {
    collections.value = (await generateApi.workspace(signal)).collections.filter(collection => canManageContent(account.value, 'content.write', collection.id))
  }, 'requestLoadFailed')
}
onMounted(loadCollections)

function importFile(file: File) {
  if (busy.value) return
  if (file.size > documentReadBytes) {
    message.value = 'workspaceFileLarge'
    return
  }
  phase.value = 'reading'
  void run(async signal => {
    const contents = await parseBrowserFile(file)
    if (signal.aborted) return
    if (!contents.trim() || contents.length > learningToolLimits.sourceChars) {
      message.value = contents.trim() ? 'workspaceSourceTooLong' : 'workspaceFileUnreadable'
      return
    }
    source.value = contents
    sourceName.value = file.name.slice(0, learningToolLimits.sourceNameChars)
    editingSource.value = false
  }, 'workspaceFileUnreadable').finally(() => { phase.value = null })
}

function generate() {
  if (busy.value || !validInput.value || !canGenerate.value) return
  const requested = totalQuestions.value
  const request = { source: source.value.trim(), sourceName: sourceName.value, typeCounts: { ...typeCounts.value }, difficulty: difficulty.value }
  phase.value = 'generating'
  void run(async signal => {
    const result = await generateApi.generate(request, signal)
    if (signal.aborted) return
    generation.value = { requested, questions: result.questions }
    draftTitle.value = request.sourceName.replace(/\.[^.]+$/, '')
  }, 'genFailed').finally(() => { phase.value = null })
}

function saveDraft() {
  const output = generation.value
  if (busy.value || !output || !canSave.value || !collectionId.value || !draftTitle.value.trim()) return
  const id = newId()
  const draft = { collectionId: collectionId.value, title: draftTitle.value.trim(), questions: output.questions }
  phase.value = 'saving'
  void run(async signal => {
    await generateApi.saveDraft(id, draft, signal)
    if (!signal.aborted) await router.push({ name: 'manager-collection', params: { id: draft.collectionId }, query: { resource: id } })
  }, 'genSaveFailed').finally(() => { phase.value = null })
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader :title="i18n.t('genTitle')" :description="i18n.t('genSubtitle')" />
    <WorkspaceNotice v-if="!canGenerate" :text="i18n.t('workspaceActionDenied')" />
    <form v-else class="space-y-6" :aria-busy="busy" @submit.prevent="generate">
      <div class="grid gap-4 lg:grid-cols-2">
        <Card class="min-w-0">
          <CardHeader><CardTitle>{{ i18n.t('genSource') }}</CardTitle></CardHeader>
          <CardContent>
            <GenerationSource v-model:source="source" v-model:source-name="sourceName" v-model:editing="editingSource" :disabled="busy" @file="importFile" />
          </CardContent>
        </Card>
        <Card class="min-w-0">
          <CardHeader><CardTitle>{{ i18n.t('genQuestions') }}</CardTitle></CardHeader>
          <CardContent class="space-y-5">
            <GenerationQuestionTypes v-model="typeCounts" :max="learningToolLimits.questions" :disabled="busy" />
            <Separator />
            <GenerationDifficulty v-model="difficulty" :disabled="busy" />
          </CardContent>
        </Card>
      </div>
      <div class="flex flex-col items-center gap-2 text-center">
        <Button type="submit" size="lg" :disabled="busy || !validInput" :aria-describedby="`${id}-data`">
          <Sparkles aria-hidden="true" />{{ i18n.t('genGenerateBtn') }}
        </Button>
        <p :id="`${id}-data`" class="max-w-xl text-sm text-muted-foreground">{{ i18n.t('workspaceAIData') }}</p>
      </div>
    </form>

    <p v-if="phase" role="status" class="flex items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" />{{ i18n.t(phase === 'reading' ? 'workspaceReadingFile' : phase === 'generating' ? 'genGenerating' : 'savedSaving') }}
    </p>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message, { size: i18n.formatFileSize(documentReadBytes) })" />

    <section v-if="generation" class="space-y-4" :aria-labelledby="`${id}-results`">
      <div class="space-y-1">
        <h2 :id="`${id}-results`" class="text-xl font-semibold">{{ i18n.t('previewQuestionCount', { n: generation.questions.length }) }}</h2>
        <p class="text-sm text-muted-foreground">{{ i18n.t('workspaceDraftReview') }}</p>
      </div>
      <WorkspaceNotice v-if="generation.questions.length < generation.requested"
        :text="i18n.t('workspaceGenerationShort', { actual: generation.questions.length, expected: generation.requested })" />
      <ol class="space-y-4">
        <li v-for="(question, index) in generation.questions" :key="question.id || index">
          <QuestionCard :question="question" :question-number="index + 1" :user-answer="null" :is-correct="null" submitted />
        </li>
      </ol>

      <Card v-if="canSave && collections.length">
        <form @submit.prevent="saveDraft">
          <CardHeader>
            <CardTitle>{{ i18n.t('workspaceSaveDraft') }}</CardTitle>
          </CardHeader>
          <CardContent class="grid gap-4 py-4 sm:grid-cols-2">
            <Field>
              <FieldLabel :for="`${id}-title`">{{ i18n.t('managerResourceTitle') }}</FieldLabel>
              <Input :id="`${id}-title`" v-model="draftTitle" required :maxlength="practiceSetLimits.title" :disabled="busy" />
            </Field>
            <Field>
              <FieldLabel :for="`${id}-collection`">{{ i18n.t('workspaceCollection') }}</FieldLabel>
              <NativeSelect :id="`${id}-collection`" v-model="collectionId" class="w-full" required :disabled="busy">
                <option value="" disabled>{{ i18n.t('workspaceChooseCollection') }}</option>
                <option v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</option>
              </NativeSelect>
            </Field>
          </CardContent>
          <CardFooter>
            <Button type="submit" :disabled="busy || !collectionId || !draftTitle.trim()">{{ i18n.t('managerSaveDraft') }}</Button>
          </CardFooter>
        </form>
      </Card>
      <WorkspaceNotice v-else-if="canSave" :text="i18n.t('workspaceCreateCollection')">
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'manager', query: { section: 'collections' } }">{{ i18n.t('managerCollections') }}</RouterLink></Button>
      </WorkspaceNotice>
    </section>
  </div>
</template>
