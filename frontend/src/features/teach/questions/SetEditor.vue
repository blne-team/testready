<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, Trash2 } from '@lucide/vue'
import { practiceSetLimits, questionSchema, type Question } from '@testready/shared'
import { questionImageUrl } from '@/app/attempts'
import DraftForm from '@/app/DraftForm.vue'
import { HostedRequestError } from '@/app/http'
import { useKept, type useRead } from '@/app/data'
import { useEditedPart } from '@/app/useEditedPart'
import { useAssistantPlace } from '@/assistant/place'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListDetail from '@/ui/ListDetail.vue'
import PageFrame from '@/ui/PageFrame.vue'
import SwitchField from '@/ui/SwitchField.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Tabs, TabsList, TabsTrigger } from '@/ui/components/tabs'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { previewProps } from '@/ui/question/questionPreview'
import { questionsApi, type SetContent, type WholeSet } from './api'
import ImportDialog, { type ImportedQuestions } from './ImportDialog.vue'
import { blankQuestion, issuesOf, trimmed } from './questionDraft'
import QuestionFields from './QuestionFields.vue'
import QuestionList from './QuestionList.vue'
import RecordActions from '../RecordActions.vue'
import RecordStanding from '../RecordStanding.vue'
import { useCourseTrail } from '../useCourseTrail'
import { useQuestionImages } from './useQuestionImages'
import { useActs } from '../useRecord'

/**
 * A practice set's draft: its name and whom it is for, and its questions, of which one is open beside the list, or in its place
 * on a phone. The open one is in the address (`question`). Everything is saved together, and published as it was saved.
 */
const props = defineProps<{ whole: WholeSet; read: Pick<ReturnType<typeof useRead>, 'message' | 'busy' | 'retry'> }>()
const i18n = useI18nStore()
const [route, router] = [useRoute(), useRouter()]
const id = useId()
const { id: setId, collectionId: courseId } = props.whole.practiceSet
const set = computed(() => props.whole.practiceSet)
const locked = computed(() => !set.value.can.includes('content.write'))
const { trail } = useCourseTrail(courseId, 'questions')
const kept = useKept()
const keep = (now: WholeSet) => kept.put(questionsApi.set(setId), now)
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'practice_set', id: setId }, label: set.value.title }))

/** The revision the next request of a save is over: a save that failed midway reached a later one than was read. */
let revision = set.value.revision
watch(() => set.value.revision, now => { revision = now }, { flush: 'sync' })
const contentOf = ({ practiceSet: { title, examOnly }, questions }: WholeSet): SetContent => ({ title, examOnly, questions })
const part = useEditedPart(() => contentOf(props.whole), {
  async save({ title, examOnly, questions }, saved, signal) {
    // As the Worker keeps them, such as without the spaces around an option.
    const content = { title: title.trim(), examOnly, questions: questions.map(question => questionSchema.parse(trimmed(question))) }
    try {
      return await questionsApi.saveSet(set.value, content, saved.questions, revision, signal, reached => { revision = reached })
    } catch (error) {
      if (!(error instanceof HostedRequestError) || error.code !== 'management_conflict') throw error
      // The refusal names the set alone, and the draft is compared with its questions.
      throw new HostedRequestError(error.status, { error: error.code, current: await questionsApi.readSet(setId, signal) })
    }
  },
  part: contentOf,
  current(refusal) {
    const now = refusal.details.current as WholeSet | undefined
    if (!now) return null
    keep(now)
    revision = now.practiceSet.revision
    return contentOf(now)
  },
  onSaved: (_content, whole) => keep(whole),
})
const { draft, dirty } = part
const images = useQuestionImages(courseId, (questionId, imageId) => {
  const at = questions.value.findIndex(question => question.id === questionId)
  const question = questions.value[at]
  if (question) questions.value[at] = { ...question, image: { id: imageId, description: question.image?.description ?? '' } }
})
/** An image being stored is part of what is saved, so saving waits for it. */
const form = { ...part, busy: computed(() => part.busy.value || images.busy.value) }

const questions = computed(() => draft.value.questions)
const untitled = computed(() => !draft.value.title.trim())
const incomplete = computed(() => questions.value.find(question => issuesOf(question).length))

const { listBesideRecord } = useLayoutBreakpoints()
const chosen = computed(() => questions.value.findIndex(question => question.id === route.query.question))
const at = computed(() => chosen.value >= 0 ? chosen.value : listBesideRecord.value && questions.value.length ? 0 : -1)
const open = computed(() => questions.value[at.value])
/** Beside the list, choosing another question is no step back leads to. */
const placeOf = (question?: Question) => ({ query: question && { question: question.id }, replace: listBesideRecord.value })
const detail = ref<HTMLElement>()
const about = ref<HTMLElement>()
const mode = ref<'edit' | 'preview'>('edit')
const writing = computed(() => !locked.value && mode.value === 'edit')

async function show(question?: Question, focus = '[data-heading]') {
  // Where the question takes the list's place, a step back leads to the list.
  await router.push({ ...placeOf(question), replace: chosen.value >= 0 || listBesideRecord.value })
  await nextTick()
  detail.value?.querySelector<HTMLElement>(focus)?.focus()
}
function add() {
  const question = blankQuestion()
  questions.value.push(question)
  mode.value = 'edit'
  void show(question, '[data-prompt]')
}
function take({ examOnly, questions: added }: ImportedQuestions) {
  // What a file keeps for exams is not to open to practice because its set was made a moment ago.
  if (!questions.value.length && examOnly) draft.value.examOnly = true
  questions.value.push(...added)
  toast.success(i18n.t('questionsImported', added.length))
  void show(added[0])
}

let undo: string | number | undefined
const forget = () => { if (undo !== undefined) toast.dismiss(undo) }
watch(part.busy, saving => { if (saving) forget() })
onScopeDispose(forget)
function remove() {
  const index = at.value
  const [question] = questions.value.splice(index, 1)
  forget()
  undo = toast.success(i18n.t('questionRemoved', { position: i18n.n(index + 1) }), { action: { label: i18n.t('commonUndo'), onClick() {
    questions.value.splice(index, 0, question!)
    void show(question)
  } } })
  void show(questions.value[index] ?? questions.value[index - 1])
}
function move(by: number) {
  const index = at.value
  const [question] = questions.value.splice(index, 1)
  questions.value.splice(index + by, 0, question!)
}

/** Leads to the first field that keeps the set from being saved, which shows only while its question is open. */
async function reveal() {
  if (untitled.value) {
    if (!listBesideRecord.value) await show()
    await nextTick()
    about.value?.querySelector('input')?.focus()
  } else if (incomplete.value) {
    mode.value = 'edit'
    await show(incomplete.value, '[aria-invalid="true"]')
  }
}

const doing = useActs(props.read.retry)
watch(() => set.value.revision, () => { doing.problems.value = [] })
const acts = computed(() => ({
  publish: {
    label: i18n.t('practiceSetPublish'), said: 'practiceSetPublished' as const,
    effect: i18n.t(set.value.examOnly ? 'practiceSetPublishConfirmExamOnly' : 'practiceSetPublishConfirm', { questions: i18n.t('practiceSetPublishQuestions', set.value.questionCount) }),
    async run(signal: AbortSignal) {
      const { practiceSet } = await questionsApi.publishSet(setId, set.value.revision, signal)
      keep({ ...props.whole, practiceSet })
    },
  },
  remove: {
    label: i18n.t('practiceSetDelete'), effect: i18n.t('teachDeleteUnseen'), said: 'practiceSetDeleted' as const,
    async run(signal: AbortSignal) {
      await questionsApi.removeSet(setId, signal)
      part.discard()
      await nextTick()
      await router.replace({ name: 'teach-course', params: { courseId, tab: 'questions' } })
      await kept.drop(questionsApi.set(setId))
      void kept.renew()
    },
  },
}))
</script>

<template>
  <PageFrame :title="set.title" content :trail="trail" :covered="chosen >= 0">
    <template #actions><RecordActions :record="set" :acts="acts" :doing="doing" :dirty="dirty" :ready="set.questionCount > 0" /></template>
    <template #below>
      <RecordStanding :record="set" :dirty="dirty" :doing="doing" :read="read">
        <Badge v-if="set.examOnly" variant="secondary">{{ i18n.t('practiceSetExamOnly') }}</Badge>
        <span class="tabular-nums">{{ i18n.t('catalogQuestionCount', set.questionCount) }}</span>
      </RecordStanding>
    </template>
    <DraftForm v-slot="{ submitted }" :part="form" :valid="!untitled && !incomplete" :locked="locked" :same-view="(to, from) => to.path === from.path" @submit="reveal">
      <div v-if="!locked" ref="about" class="grid items-start gap-4 lg:grid-cols-2" :class="chosen >= 0 && 'max-lg:hidden'">
        <Field :data-invalid="(submitted && untitled) || undefined">
          <FieldLabel :for="`${id}-title`">{{ i18n.t('managerPracticeSetTitle') }}</FieldLabel>
          <Input :id="`${id}-title`" v-model="draft.title" v-bind="i18n.content" class="pointer-coarse:h-11" autocomplete="off" :maxlength="practiceSetLimits.title" :disabled="part.busy.value"
            :aria-invalid="submitted && untitled" :aria-describedby="submitted && untitled ? `${id}-title-error` : undefined" />
          <FieldError v-if="submitted && untitled" :id="`${id}-title-error`">{{ i18n.t('contentFieldRequired') }}</FieldError>
        </Field>
        <SwitchField v-model="draft.examOnly" :label="i18n.t('practiceSetExamOnly')" :hint="i18n.t('practiceSetExamOnlyHint')" :disabled="part.busy.value" />
      </div>
      <ListDetail :open="!!open" :label="i18n.t('practiceQuestionNumber', { position: at + 1, total: questions.length })">
        <section class="grid gap-3" :aria-labelledby="`${id}-questions`">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 :id="`${id}-questions`" class="text-lg font-semibold">{{ i18n.t('practiceSetQuestions') }}</h2>
            <div v-if="!locked && questions.length" class="flex flex-wrap gap-2">
              <ImportDialog :course-id="courseId" :exam-only="draft.examOnly" :fresh="false" :disabled="form.busy.value" @imported="take" />
              <Button type="button" variant="outline" class="pointer-coarse:h-11" :disabled="part.busy.value" @click="add"><Plus aria-hidden="true" />{{ i18n.t('managerAddQuestion') }}</Button>
            </div>
          </div>
          <QuestionList v-if="questions.length" :questions="questions" :open="open?.id" :to="placeOf" />
          <Empty v-else class="border">
            <EmptyHeader>
              <EmptyMedia variant="icon"><domain.practiceSet aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{{ i18n.t('questionsNone') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t(locked ? 'questionsNoneRead' : 'questionsNoneDetail') }}</EmptyDescription>
            </EmptyHeader>
            <div v-if="!locked" class="flex flex-wrap justify-center gap-2">
              <Button type="button" class="pointer-coarse:h-11" :disabled="part.busy.value" @click="add"><Plus aria-hidden="true" />{{ i18n.t('managerAddQuestion') }}</Button>
              <ImportDialog :course-id="courseId" :exam-only="draft.examOnly" fresh :disabled="form.busy.value" @imported="take" />
            </div>
          </Empty>
        </section>
        <template #detail>
          <!-- What is under the bar at the foot of the page can be scrolled above it. -->
          <div v-if="open" ref="detail" class="grid gap-4" :class="!locked && 'lg:pb-16'">
            <BackLink class="pointer-coarse:h-11 lg:hidden" :to="placeOf()" :label="i18n.t('practiceSetBackToQuestions')" />
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 data-heading tabindex="-1" class="font-semibold tabular-nums outline-none">{{ i18n.t('practiceQuestionNumber', { position: at + 1, total: questions.length }) }}</h3>
              <div class="flex gap-1">
                <Button type="button" variant="outline" size="icon" class="pointer-coarse:size-11" :disabled="at <= 0" :aria-label="i18n.t('practiceSetPreviousQuestion')" @click="router.replace(placeOf(questions[at - 1]))"><ChevronLeft class="rtl:rotate-180" aria-hidden="true" /></Button>
                <Button type="button" variant="outline" size="icon" class="pointer-coarse:size-11" :disabled="at >= questions.length - 1" :aria-label="i18n.t('practiceSetNextQuestion')" @click="router.replace(placeOf(questions[at + 1]))"><ChevronRight class="rtl:rotate-180" aria-hidden="true" /></Button>
              </div>
            </div>
            <div v-if="!locked" class="flex flex-wrap items-center justify-between gap-2">
              <Tabs v-model="mode">
                <TabsList class="pointer-coarse:h-11">
                  <TabsTrigger value="edit" class="px-3">{{ i18n.t('questionWrite') }}</TabsTrigger>
                  <TabsTrigger value="preview" class="px-3">{{ i18n.t('questionPreview') }}</TabsTrigger>
                </TabsList>
              </Tabs>
              <div class="flex gap-1">
                <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :disabled="part.busy.value || at <= 0" :aria-label="i18n.t('practiceSetMoveUp')" :title="i18n.t('practiceSetMoveUp')" @click="move(-1)"><ArrowUp aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :disabled="part.busy.value || at >= questions.length - 1" :aria-label="i18n.t('practiceSetMoveDown')" :title="i18n.t('practiceSetMoveDown')" @click="move(1)"><ArrowDown aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="icon" class="text-destructive pointer-coarse:size-11" :disabled="part.busy.value" :aria-label="i18n.t('practiceRemoveQuestionNumber', { position: at + 1 })" :title="i18n.t('practiceRemoveQuestionNumber', { position: at + 1 })" @click="remove"><Trash2 aria-hidden="true" /></Button>
              </div>
            </div>
            <QuestionFields v-if="writing" :key="open.id" v-model:question="questions[at]!" :disabled="part.busy.value" :show-errors="submitted" :storing="images.busy.value && images.of.value === open.id"
              :image-message="images.of.value === open.id ? images.message.value : null" @image="file => images.store(open!.id, file)" />
            <QuestionCard v-else :key="`${open.id}-read`" v-bind="previewProps(trimmed(open))" :question-number="at + 1" :image-src="open.image && questionImageUrl(open.image.id)" />
          </div>
        </template>
      </ListDetail>
      <WorkspaceNotice v-if="submitted && (untitled || incomplete)" tone="error" :text="i18n.t('requestInvalid')" />
    </DraftForm>
  </PageFrame>
</template>
