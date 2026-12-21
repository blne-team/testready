<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, nextTick, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronLeft, ChevronRight, CircleAlert, Image, Plus, Trash2 } from '@lucide/vue'
import { item, newId, practiceSetLimits, questionSchema, type Question, type PracticeSetSummary } from '@testready/shared'
import { readWhole } from '@/app/paging'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Badge } from '@/ui/components/badge'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { Switch } from '@/ui/components/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { interactionLabel } from '@/ui/question/itemLabels'
import { previewProps } from '@/ui/question/questionPreview'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { catalogImageUrl } from '@/app/catalogFiles'
import type { PracticeSetForm } from '@testready/shared'
import { contentApi, practiceSetChanges } from '@/app/contentApi'
import { managerApi } from './api'
import PracticeQuestionFields from './PracticeQuestionFields.vue'
import { draftStatus } from './draftStatus'
import { useCollectionItem } from './collectionItem'

const props = defineProps<{ collectionId: string; practiceSetId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ saved: [practiceSet: PracticeSetSummary]; published: [practiceSet: PracticeSetSummary] }>()
const i18n = useI18nStore()
const id = useId()
const { open, link } = useCollectionItem('practice')
const { busy, message, failure, run } = useRequestTask()

const { listBesideRecord } = useLayoutBreakpoints()
const saved = ref<PracticeSetForm>()
const { draft, dirty, reset, commit } = useDraft(saved)
const conflict = computed(() => failure.value?.status === 409)
const uploading = ref(false)
const titleField = ref<HTMLElement>()
const list = ref<HTMLOListElement>()
const detail = ref<HTMLElement>()
const detailHeading = ref<HTMLHeadingElement>()
const showErrors = ref(false)
/** The questions as the Worker holds them, which a save sends the changes from; none for a draft not saved yet. */
const storedQuestions = shallowRef<Question[]>([])
const mode = ref<'edit' | 'preview'>(props.canWrite ? 'edit' : 'preview')

const selectedId = ref('')
const mobileDetail = ref(false)
const filter = ref('')
const page = ref(1)
const questions = computed(() => draft.value?.questions ?? [])
const selectedIndex = computed(() => questions.value.findIndex(question => question.id === selectedId.value))
const selectedQuestion = computed(() => questions.value[selectedIndex.value])
const filteredQuestions = computed(() => {
  const query = filter.value.trim().toLocaleLowerCase(i18n.contentLocale)
  return questions.value.map((question, index) => ({ question, index }))
    .filter(({ question }) => !query || question.item.prompt.toLocaleLowerCase(i18n.contentLocale).includes(query))
})
const pageCount = computed(() => Math.max(1, Math.ceil(filteredQuestions.value.length / practiceSetLimits.editorPage)))
const pageRows = computed(() => filteredQuestions.value.slice((page.value - 1) * practiceSetLimits.editorPage, page.value * practiceSetLimits.editorPage))
watch(filter, () => {
  if (list.value) list.value.scrollTop = 0
})
watch(pageCount, count => { page.value = Math.min(page.value, count) })
watch(page, () => {
  if (list.value) list.value.scrollTop = 0
})

/** A question as it is saved: a blank's empty lines are no accepted answers. */
function asSaved(question: Question): Question {
  const { interaction } = question.item
  if (interaction.kind !== 'textEntry') return question
  return { ...question, item: { ...question.item, interaction: { ...interaction, blanks: interaction.blanks.map(blank => ({ accepted: blank.accepted.filter(answer => answer.trim()) })) } } }
}

/** Whether the question is not yet a valid item, as the Worker checks it. */
const incomplete = (question: Question) => !item.safeParse(asSaved(question).item).success

const firstInvalid = computed(() => questions.value.find(incomplete))
const missingTitle = computed(() => !draft.value?.title.trim())
const titleInvalid = computed(() => showErrors.value && missingTitle.value)
const locked = computed(() => busy.value || uploading.value)
const publishable = computed(() => !!draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision && !dirty.value)
const status = computed(() => publishable.value ? 'practiceSetReadyToPublish' : draftStatus(draft.value?.revision ?? null, dirty.value))

function blankQuestion(): Question {
  return { id: newId(), item: { prompt: '', interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: '', correct: true }, { id: 'b', text: '', correct: false }] } } }
}

/** The draft with every question, read a page at a time; a save between two pages starts the read over. */
async function readDraft(practiceSetId: string, signal: AbortSignal): Promise<PracticeSetForm> {
  const { first, rows: questions } = await readWhole((cursor, abort) => managerApi.practiceSet(practiceSetId, cursor, abort),
    page => ({ revision: page.practiceSet.revision, rows: page.questions }), signal)
  const { questionCount: _count, ...summary } = first.practiceSet
  return { ...summary, questions }
}

async function load(signal: AbortSignal, practiceSetId = props.practiceSetId) {
  const practiceSet = await readDraft(practiceSetId, signal)
  if (signal.aborted) return
  commit(practiceSet)
  storedQuestions.value = practiceSet.questions
  showErrors.value = false
  if (!selectedQuestion.value) selectedId.value = practiceSet.questions[0]?.id ?? ''
}

/** After a conflict: the set as it is saved now replaces the draft. */
function reload() {
  return run(signal => load(signal, saved.value?.id ?? props.practiceSetId), 'practiceSetUnavailable')
}

function discard() {
  reset()
  showErrors.value = false
  if (!selectedQuestion.value) selectedId.value = questions.value[0]?.id ?? ''
}

onMounted(() => {
  if (props.practiceSetId !== 'new') return void run(load, 'practiceSetUnavailable')
  const question = blankQuestion()
  commit({ id: newId(), collectionId: props.collectionId, title: '', examOnly: false, questions: [question], revision: null, publishedRevision: null })
  selectedId.value = question.id
})

function revealInList(questionId: string) {
  let index = filteredQuestions.value.findIndex(({ question }) => question.id === questionId)
  if (index < 0) {
    filter.value = ''
    index = filteredQuestions.value.findIndex(({ question }) => question.id === questionId)
  }
  if (index >= 0) page.value = Math.floor(index / practiceSetLimits.editorPage) + 1
}

function scrollToSelectedRow() {
  const container = list.value
  const row = container?.querySelector<HTMLElement>('[aria-current="true"]')
  if (!container?.clientHeight || !row) return
  const bottom = row.offsetTop + row.offsetHeight
  if (row.offsetTop < container.scrollTop) container.scrollTop = row.offsetTop
  if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
}

async function selectQuestion(question: Question, focus = true) {
  selectedId.value = question.id
  mobileDetail.value = true
  revealInList(question.id)
  await nextTick()
  scrollToSelectedRow()
  if (focus) detailHeading.value?.focus()
}

async function backToQuestions() {
  mobileDetail.value = false
  revealInList(selectedId.value)
  await nextTick()
  list.value?.querySelector<HTMLElement>('[aria-current="true"]')?.focus()
}

function filterQuestions() {
  page.value = 1
}

function navigateQuestion(offset: number) {
  const question = questions.value[selectedIndex.value + offset]
  if (question) void selectQuestion(question, !listBesideRecord.value)
}

function addQuestion() {
  const question = blankQuestion()
  draft.value?.questions.push(question)
  mode.value = 'edit'
  void selectQuestion(question)
}

function removeQuestion(done: () => void) {
  const index = selectedIndex.value
  draft.value?.questions.splice(index, 1)
  done()
  const next = questions.value[index] ?? questions.value[index - 1]
  if (next) void selectQuestion(next)
}

async function moveQuestion(offset: number) {
  const items = draft.value?.questions
  const index = selectedIndex.value
  if (!items || index < 0 || !items[index + offset]) return
  const [question] = items.splice(index, 1)
  items.splice(index + offset, 0, question!)
  revealInList(selectedId.value)
  await nextTick()
  scrollToSelectedRow()
}

/** Reveal the offending panel before moving focus to its first invalid field. */
async function showInvalid() {
  showErrors.value = true
  mode.value = 'edit'
  const question = firstInvalid.value
  if (question) {
    await selectQuestion(question, false)
    detail.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  } else {
    await nextTick()
    titleField.value?.querySelector('input')?.focus()
  }
}

function save() {
  const practiceSet = draft.value
  if (!practiceSet || !props.canWrite || locked.value) return
  if (missingTitle.value || firstInvalid.value) return void showInvalid()
  return run(async signal => {
    // The stored form of the questions, as the Worker keeps them, such as trimmed options.
    const form = { ...practiceSet, questions: practiceSet.questions.map(question => questionSchema.parse(asSaved(question))) }
    const summary = await contentApi.savePracticeSet(form, practiceSetChanges(form, storedQuestions.value), signal, ({ revision }) => {
      // A save that fails midway is repeated from the revision it reached.
      if (saved.value) saved.value.revision = revision
      if (draft.value) draft.value.revision = revision
    })
    if (signal.aborted) return
    commit({ ...form, revision: summary.revision, publishedRevision: summary.publishedRevision })
    storedQuestions.value = form.questions
    showErrors.value = false
    emit('saved', summary)
    toast.success(i18n.t('practiceSetSaved'))
    if (props.practiceSetId === 'new') await open(practiceSet.id, { replace: true })
  }, 'commonSaveError')
}

function publish(_action: 'publish' | 'withdraw', done?: () => void) {
  const practiceSet = draft.value
  if (!practiceSet || practiceSet.revision === null || !publishable.value || !props.canPublish || locked.value) return
  const revision = practiceSet.revision
  return run(async signal => {
    const { practiceSet: summary } = await managerApi.publishPracticeSet(practiceSet.id, revision, signal)
    if (signal.aborted) return
    commit({ ...practiceSet, revision: summary.revision, publishedRevision: summary.publishedRevision })
    done?.()
    emit('published', summary)
    toast.success(i18n.t('practiceSetPublished'))
  }, 'commonSaveError')
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <BackLink :to="link()" :label="i18n.t('managerPracticeSets')" />
    <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-else-if="!draft" />
    <form v-else class="grid min-w-0 gap-4" novalidate @submit.prevent="save">
      <DiscardChangesGuard :dirty="canWrite && dirty" />
      <Card class="gap-3 py-3 sm:gap-4 sm:py-4">
        <CardHeader class="px-4 sm:px-6">
          <CardTitle class="text-lg wrap-break-word">
            <bdi v-if="draft.title.trim()" v-bind="i18n.content">{{ draft.title.trim() }}</bdi>
            <template v-else>{{ i18n.t('managerNewPracticeSet') }}</template>
          </CardTitle>
          <CardDescription>{{ i18n.t('practiceSetQuestionCount', { n: draft.questions.length }) }}</CardDescription>
          <CardAction class="flex flex-wrap items-center justify-end gap-2">
            <Badge v-if="draft.examOnly" variant="secondary">{{ i18n.t('practiceSetExamOnly') }}</Badge>
            <PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" />
          </CardAction>
        </CardHeader>
        <CardContent class="px-4 sm:px-6">
          <fieldset ref="titleField" class="grid min-w-0 gap-4" :disabled="busy || !canWrite">
            <Field :data-invalid="titleInvalid || undefined">
              <FieldLabel :for="id + '-title'">{{ i18n.t('managerPracticeSetTitle') }}</FieldLabel>
              <Input :id="id + '-title'" v-model="draft.title" v-bind="i18n.content" :maxlength="practiceSetLimits.title"
                :aria-invalid="titleInvalid" :aria-describedby="titleInvalid ? id + '-title-error' : undefined" />
              <FieldError v-if="titleInvalid" :id="id + '-title-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>
            <Field orientation="horizontal" class="items-start rounded-lg border p-4">
              <FieldContent>
                <FieldLabel :for="id + '-exam-only'">{{ i18n.t('practiceSetExamOnly') }}</FieldLabel>
                <FieldDescription :id="id + '-exam-only-hint'">{{ i18n.t('practiceSetExamOnlyHint') }}</FieldDescription>
              </FieldContent>
              <Switch :id="id + '-exam-only'" v-model="draft.examOnly" :disabled="busy || !canWrite" :aria-describedby="id + '-exam-only-hint'" />
            </Field>
          </fieldset>
        </CardContent>
      </Card>

      <div class="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
        <section :class="mobileDetail ? 'hidden lg:block' : ''" :aria-labelledby="id + '-questions'">
          <Card class="gap-4 py-4">
            <CardHeader class="gap-3 px-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <CardTitle :id="id + '-questions'" class="text-base">{{ i18n.t('practiceSetQuestions') }}</CardTitle>
                <Button v-if="canWrite" variant="outline" size="sm" type="button" :disabled="locked" @click="addQuestion">
                  <Plus aria-hidden="true" />{{ i18n.t('managerAddQuestion') }}
                </Button>
              </div>
              <Input v-model="filter" type="search" :aria-label="i18n.t('practiceSetFilter')"
                :placeholder="i18n.t('practiceSetFilter')" @update:model-value="filterQuestions" />
            </CardHeader>
            <CardContent class="grid min-w-0 gap-3 px-4">
              <ol v-if="pageRows.length" ref="list" class="relative max-h-[min(55dvh,36rem)] space-y-1 overflow-y-auto overscroll-contain p-1">
                <li v-for="{ question, index } in pageRows" :key="question.id">
                  <Button variant="ghost" type="button" :disabled="locked"
                    :aria-current="question.id === selectedId ? 'true' : undefined"
                    class="h-auto w-full justify-start gap-2 px-2 py-1.5 text-start aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground"
                    @click="selectQuestion(question)">
                    <span class="w-8 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{{ index + 1 }}</span>
                    <span class="grid min-w-0 flex-1 gap-0.5">
                      <span class="truncate text-xs text-muted-foreground">{{ i18n.t(interactionLabel(question.item)) }}</span>
                      <span v-if="question.item.prompt.trim()" class="truncate" v-bind="i18n.content">{{ question.item.prompt }}</span>
                      <span v-else class="truncate">{{ i18n.t('practiceSetBlankQuestion') }}</span>
                    </span>
                    <span v-if="question.image" :title="i18n.t('practiceSetQuestionHasImage')">
                      <Image class="text-muted-foreground" aria-hidden="true" />
                      <span class="sr-only">{{ i18n.t('practiceSetQuestionHasImage') }}</span>
                    </span>
                    <span v-if="incomplete(question)" :title="i18n.t('practiceSetIncompleteQuestion')">
                      <CircleAlert class="text-destructive" aria-hidden="true" />
                      <span class="sr-only">{{ i18n.t('practiceSetIncompleteQuestion') }}</span>
                    </span>
                  </Button>
                </li>
              </ol>
              <p v-else class="py-2 text-sm text-muted-foreground" role="status">{{ i18n.t('practiceSetNoMatches') }}</p>
              <nav v-if="pageCount > 1" class="flex items-center justify-between gap-1 border-t pt-3" :aria-label="i18n.t('practiceSetQuestions')">
                <Button variant="outline" size="icon-sm" type="button" :disabled="page <= 1"
                  :aria-label="i18n.t('practiceSetPreviousPage')" @click="page--">
                  <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
                </Button>
                <span class="text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
                  {{ i18n.t('practiceSetPage', { page, total: pageCount }) }}
                </span>
                <Button variant="outline" size="icon-sm" type="button" :disabled="page >= pageCount"
                  :aria-label="i18n.t('practiceSetNextPage')" @click="page++">
                  <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
                </Button>
              </nav>
            </CardContent>
          </Card>
        </section>

        <section v-if="selectedQuestion" ref="detail" class="min-w-0 space-y-3" :class="!mobileDetail ? 'hidden lg:block' : ''"
          :aria-labelledby="id + '-detail'">
          <Button variant="ghost" size="sm" type="button" class="-ms-2 lg:hidden" :disabled="locked" @click="backToQuestions">
            <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('practiceSetBackToQuestions') }}
          </Button>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 :id="id + '-detail'" ref="detailHeading" tabindex="-1" class="text-base font-semibold">
              {{ i18n.t('practiceQuestionNumber', { position: selectedIndex + 1, total: questions.length }) }}
            </h2>
            <div class="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" type="button" :disabled="locked || selectedIndex <= 0"
                :aria-label="i18n.t('practiceSetPreviousQuestion')" :title="i18n.t('practiceSetPreviousQuestion')" @click="navigateQuestion(-1)">
                <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
              </Button>
              <Button variant="outline" size="icon-sm" type="button" :disabled="locked || selectedIndex >= questions.length - 1"
                :aria-label="i18n.t('practiceSetNextQuestion')" :title="i18n.t('practiceSetNextQuestion')" @click="navigateQuestion(1)">
                <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
              </Button>
            </div>
          </div>
          <Tabs v-model="mode" class="min-w-0 gap-3">
            <div v-if="canWrite" class="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="edit" class="px-3" :disabled="locked">{{ i18n.t('managerEdit') }}</TabsTrigger>
                <TabsTrigger value="preview" class="px-3" :disabled="locked">{{ i18n.t('managerPreview') }}</TabsTrigger>
              </TabsList>
              <div v-if="mode === 'edit'" class="flex items-center gap-1">
                <Button variant="ghost" size="icon-sm" type="button" :disabled="locked || selectedIndex <= 0"
                  :aria-label="i18n.t('practiceSetMoveUp')" :title="i18n.t('practiceSetMoveUp')" @click="moveQuestion(-1)">
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon-sm" type="button" :disabled="locked || selectedIndex >= questions.length - 1"
                  :aria-label="i18n.t('practiceSetMoveDown')" :title="i18n.t('practiceSetMoveDown')" @click="moveQuestion(1)">
                  <ArrowDown aria-hidden="true" />
                </Button>
                <ConfirmAction v-if="questions.length > 1" :title="i18n.t('practiceRemoveQuestionNumber', { position: selectedIndex + 1 })"
                  :description="i18n.t('practiceSetRemoveQuestionHint')" :confirm-label="i18n.t('practiceRemoveQuestionNumber', { position: selectedIndex + 1 })"
                  destructive @confirm="removeQuestion">
                  <Button variant="ghost" size="icon-sm" type="button" :disabled="locked"
                    :aria-label="i18n.t('practiceRemoveQuestionNumber', { position: selectedIndex + 1 })">
                    <Trash2 aria-hidden="true" />
                  </Button>
                </ConfirmAction>
              </div>
            </div>
            <TabsContent v-if="canWrite && mode === 'edit'" value="edit" class="min-w-0">
              <Card class="py-4">
                <CardContent class="px-4 sm:px-6">
                  <fieldset class="min-w-0" :disabled="busy">
                    <PracticeQuestionFields :key="selectedQuestion.id" v-model:question="draft.questions[selectedIndex]!" :collection-id="collectionId"
                      :disabled="busy" :show-errors="showErrors" @uploading="uploading = $event" />
                  </fieldset>
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent v-if="mode === 'preview'" value="preview" class="min-w-0">
              <QuestionCard :key="selectedQuestion.id" v-bind="previewProps(asSaved(selectedQuestion))" :question-number="selectedIndex + 1"
                :image-src="selectedQuestion.image ? catalogImageUrl(selectedQuestion.image.id) : undefined" />
            </TabsContent>
          </Tabs>
        </section>
        <p v-else class="hidden text-sm text-muted-foreground lg:block">{{ i18n.t('practiceSetNoSelection') }}</p>
      </div>

      <WorkspaceNotice v-if="showErrors && (missingTitle || firstInvalid)" tone="error" :text="i18n.t('requestInvalid')" />
      <WorkspaceNotice v-else-if="message" tone="error" :text="i18n.t(message)">
        <Button v-if="conflict" variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonReload') }}</Button>
      </WorkspaceNotice>
      <div v-if="canWrite || canPublish"
        class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10">
        <Button v-if="canWrite" type="submit" :variant="draft.revision === null || dirty ? 'default' : 'outline'"
          :disabled="locked || (draft.revision !== null && !dirty)">
          <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}
        </Button>
        <Button v-if="canWrite && dirty" variant="ghost" type="button" :disabled="locked" @click="discard">{{ i18n.t('commonDiscardChanges') }}</Button>
        <PublicationActions :revision="draft.revision" :published-revision="draft.publishedRevision"
          :can-publish="canPublish" :busy="busy" :publish-disabled="locked || !publishable" publish-label="managerPublishPracticeSet"
          :publish-confirmation="i18n.t(draft.examOnly ? 'practiceSetPublishConfirmExamOnly' : 'practiceSetPublishConfirm',
            { questions: i18n.t('practiceSetPublishQuestions', draft.questions.length) })"
          :withdrawal="false" hide-badge :error="message && i18n.t(message)" @status="publish" />
        <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(status) }}</span>
      </div>
    </form>
  </div>
</template>
