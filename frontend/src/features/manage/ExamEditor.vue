<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { Plus, Trash2 } from '@lucide/vue'
import { examDefaults, examLimits, newId, type ExamDraft, type ExamSetChoice, type ExamSummary } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { managerApi } from './api'
import { draftStatus } from './draftStatus'
import { useCollectionItem } from './collectionItem'

const props = defineProps<{ collectionId: string; examId: string; sets: readonly ExamSetChoice[]; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ saved: [exam: ExamSummary]; published: [exam: ExamSummary]; refresh: [] }>()
const i18n = useI18nStore()
const id = useId()
const { open, link } = useCollectionItem('exams')
const { busy, message, failure, run } = useRequestTask()

type Draft = Omit<ExamDraft, 'revision' | 'sections'> & {
  revision: number | null
  sections: { key: string; slug: string; count: number }[]
}

const saved = ref<Draft>()
const { draft, dirty, reset, commit } = useDraft(saved)
const submitted = ref(false)
const savedId = ref<string>()
const conflict = computed(() => failure.value?.status === 409)
const total = computed(() => draft.value?.sections.reduce((sum, section) => sum + section.count, 0) ?? 0)
const setBySlug = computed(() => new Map(props.sets.map(set => [set.slug, set])))
const available = computed(() => props.sets.filter(set => !draft.value?.sections.some(section => section.slug === set.slug)))
const wholeBetween = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max
const titleValid = computed(() => !!draft.value?.title.trim() && draft.value.title.trim().length <= examLimits.title)
const minutesValid = computed(() => !!draft.value && wholeBetween(draft.value.minutes, examLimits.minutes))
const passValid = computed(() => !!draft.value && wholeBetween(draft.value.passPercent, examLimits.passPercent))
const countMax = (slug: string) => setBySlug.value.get(slug)?.questionCount ?? 0
const sectionsValid = computed(() => !!draft.value?.sections.length && draft.value.sections.length <= examLimits.sections &&
  new Set(draft.value.sections.map(section => section.slug)).size === draft.value.sections.length &&
  draft.value.sections.every(section => wholeBetween(section.count, countMax(section.slug))) && total.value <= examLimits.questions)
const publishBlocker = computed(() => dirty.value ? 'examSaveBeforePublishing' : !sectionsValid.value ? 'examSectionsInvalid' : undefined)
const withdrawal = { label: 'learningWithdraw', description: 'examWithdrawConfirm' } as const

function install(exam: Draft) {
  commit(exam)
  submitted.value = false
}

function discard() {
  reset()
  submitted.value = false
}

/** Shows `exam` as the server has it. */
function installSaved(exam: ExamDraft) {
  install({ ...exam, sections: exam.sections.map(section => ({ ...section, key: newId() })) })
  savedId.value = exam.id
}

async function load(signal: AbortSignal, examId = savedId.value ?? props.examId) {
  const { exam } = await managerApi.exam(examId, signal)
  if (signal.aborted) return
  if (exam.collectionId !== props.collectionId) throw new Error('Exam is outside this collection')
  installSaved(exam)
}

onMounted(() => {
  if (props.examId !== 'new') return void run(load, 'examUnavailable')
  const set = available.value[0]
  install({
    id: newId(), collectionId: props.collectionId, title: '', ...examDefaults,
    sections: set ? [{ key: newId(), slug: set.slug, count: 1 }] : [], revision: null, publishedRevision: null,
  })
})

function reload(done?: () => void) {
  return run(async signal => {
    const examId = savedId.value ?? props.examId
    if (examId === 'new') return
    await load(signal, examId)
    if (!signal.aborted) done?.()
  }, 'examUnavailable')
}

function save() {
  const exam = draft.value
  submitted.value = true
  if (!exam || !props.canWrite || !dirty.value || conflict.value ||
      !titleValid.value || !minutesValid.value || !passValid.value || !sectionsValid.value) return
  const { id, title, collectionId, minutes, passPercent, sections, revision } = exam
  return run(async signal => {
    const { exam: savedExam } = await managerApi.saveExam(id, {
      title: title.trim(), collectionId, minutes, passPercent, revision, sections: sections.map(({ slug, count }) => ({ slug, count })),
    }, signal)
    if (signal.aborted) return
    installSaved(savedExam)
    const { sections: _sections, ...summary } = savedExam
    emit('saved', summary)
    toast.success(i18n.t('managerSaved'))
    if (props.examId === 'new') await open(id, { replace: true })
  }, 'commonSaveError')
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const exam = draft.value
  if (!exam || exam.revision === null || !props.canPublish || dirty.value || conflict.value ||
      (action === 'publish' && publishBlocker.value)) return
  const revision = exam.revision
  return run(async signal => {
    const { exam: summary } = await managerApi.examStatus(exam.id, revision, action, signal)
    if (signal.aborted) return
    install({ ...saved.value!, revision: summary.revision, publishedRevision: summary.publishedRevision })
    done?.()
    emit('published', summary)
    toast.success(i18n.t(action === 'publish' ? 'examPublished' : 'examWithdrawn'))
  }, 'commonSaveError')
}

function addSection() {
  const sections = draft.value?.sections
  const set = available.value[0]
  if (sections && set && sections.length < examLimits.sections) {
    sections.push({ key: newId(), slug: set.slug, count: 1 })
  }
}

async function refreshConflict(done: () => void) {
  if (props.examId === 'new' && !savedId.value) {
    emit('refresh')
    // A new draft has no server revision to reload. Keep it while refreshing the set choices.
    message.value = null
    failure.value = null
    done()
  } else {
    await reload(done)
  }
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <DiscardChangesGuard :dirty="dirty" :same-view="(to, from) => to.path === from.path" />
    <BackLink :to="link()" :label="i18n.t('navExams')" />
    <WorkspaceNotice v-if="message" :text="i18n.t(conflict ? 'examEditConflict' : message)" tone="error">
      <ConfirmAction v-if="conflict && dirty && (savedId || examId !== 'new')" :title="i18n.t('commonReload')"
        :description="i18n.t('commonDiscardChangesEffect')" :confirm-label="i18n.t('commonReload')" :busy="busy"
        :error="message && !conflict ? i18n.t(message) : null" @confirm="refreshConflict">
        <Button size="sm" variant="outline" :disabled="busy">{{ i18n.t('commonReload') }}</Button>
      </ConfirmAction>
      <Button v-else-if="conflict" size="sm" variant="outline" :disabled="busy" @click="refreshConflict(() => {})">
        {{ i18n.t(examId === 'new' && !savedId ? 'examRefreshSets' : 'commonReload') }}
      </Button>
      <Button v-else-if="!draft || (!dirty && savedId)" size="sm" variant="outline" :disabled="busy" @click="reload()">
        {{ i18n.t('commonRetry') }}
      </Button>
    </WorkspaceNotice>
    <LoadingState v-if="!draft && !message" />
    <Card v-if="draft" class="max-w-3xl">
      <form class="contents" novalidate @submit.prevent="save">
        <CardHeader>
          <CardTitle>{{ i18n.t(draft.revision === null ? 'managerExamNew' : 'managerExamEdit') }}</CardTitle>
          <div class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" />
            {{ i18n.t(draftStatus(draft.revision, dirty)) }}
          </div>
        </CardHeader>
        <CardContent class="grid gap-6">
          <fieldset class="grid min-w-0 gap-4 sm:grid-cols-2" :disabled="busy || !canWrite">
            <Field class="sm:col-span-2">
              <FieldLabel :for="id + '-title'">{{ i18n.t('examTitleLabel') }}</FieldLabel>
              <Input :id="id + '-title'" v-model="draft.title" v-bind="i18n.content" required :maxlength="examLimits.title"
                :aria-invalid="submitted && !titleValid" />
              <FieldError v-if="submitted && !titleValid">{{ i18n.t('examTitleRequired') }}</FieldError>
            </Field>
            <Field>
              <FieldLabel :for="id + '-minutes'">{{ i18n.t('examMinutesLabel') }}</FieldLabel>
              <Input :id="id + '-minutes'" :model-value="draft.minutes || ''" type="number" min="1" :max="examLimits.minutes" required
                :aria-invalid="submitted && !minutesValid" @update:model-value="draft.minutes = Number($event)" />
              <FieldError v-if="submitted && !minutesValid">{{ i18n.t('examCountRange', { max: examLimits.minutes }) }}</FieldError>
            </Field>
            <Field>
              <FieldLabel :for="id + '-pass'">{{ i18n.t('examPassPercentLabel') }}</FieldLabel>
              <Input :id="id + '-pass'" :model-value="draft.passPercent || ''" type="number" min="1" :max="examLimits.passPercent" required
                :aria-invalid="submitted && !passValid" @update:model-value="draft.passPercent = Number($event)" />
              <FieldError v-if="submitted && !passValid">{{ i18n.t('examCountRange', { max: examLimits.passPercent }) }}</FieldError>
            </Field>
          </fieldset>
          <fieldset class="min-w-0 space-y-3 border-t pt-4" :disabled="busy || !canWrite">
            <legend class="pe-2 font-semibold">{{ i18n.t('examSections') }}</legend>
            <FieldDescription>{{ i18n.t(sets.length ? 'examSectionsHint' : 'examNeedsSets') }}</FieldDescription>
            <div v-for="(section, index) in draft.sections" :key="section.key"
              class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
              <Field class="col-span-2 sm:col-span-1">
                <FieldLabel :for="section.key + '-set'">{{ i18n.t('examSectionSet', { n: index + 1 }) }}</FieldLabel>
                <NativeSelect :id="section.key + '-set'" :model-value="section.slug" v-bind="i18n.content"
                  class="w-full" :aria-invalid="!setBySlug.has(section.slug)" @update:model-value="section.slug = String($event)">
                  <NativeSelectOption v-if="!setBySlug.has(section.slug)" :value="section.slug" :lang="i18n.locale">
                    {{ i18n.t('examSetUnavailable') }}
                  </NativeSelectOption>
                  <NativeSelectOption v-for="set in [setBySlug.get(section.slug), ...available].filter(item => item !== undefined)" :key="set.slug" :value="set.slug">
                    {{ set.examOnly ? i18n.t('examSetExamOnly', { title: set.title }) : set.title }}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel :for="section.key + '-count'">{{ i18n.t('examDrawCount') }}</FieldLabel>
                <Input :id="section.key + '-count'" :model-value="section.count || ''" type="number" min="1" :max="countMax(section.slug)"
                  :aria-invalid="!wholeBetween(section.count, countMax(section.slug))" required @update:model-value="section.count = Number($event)" />
                <FieldDescription v-if="countMax(section.slug)">{{ i18n.t('examSetCapacity', { n: countMax(section.slug) }) }}</FieldDescription>
              </Field>
              <Button v-if="canWrite" type="button" variant="outline" size="icon" class="mt-7"
                :aria-label="i18n.t('examRemoveSection', { n: index + 1 })" @click="draft.sections.splice(index, 1)">
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <Button v-if="canWrite" type="button" size="sm" variant="outline"
                :disabled="!available.length || draft.sections.length >= examLimits.sections || total >= examLimits.questions" @click="addSection">
                <Plus aria-hidden="true" />{{ i18n.t('examAddSection') }}
              </Button>
              <p class="text-sm font-medium tabular-nums">{{ i18n.t('examTotal', { n: total, max: examLimits.questions }) }}</p>
            </div>
            <FieldError v-if="submitted && !sectionsValid">{{ i18n.t('examSectionsInvalid') }}</FieldError>
          </fieldset>
        </CardContent>
        <CardFooter class="flex flex-wrap gap-3 border-t">
          <Button v-if="canWrite" type="submit" :disabled="busy || !dirty || conflict">
            <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}
          </Button>
          <Button v-if="canWrite && dirty" variant="ghost" type="button" :disabled="busy" @click="discard">{{ i18n.t('commonDiscardChanges') }}</Button>
          <PublicationActions :revision="draft.revision" :published-revision="draft.publishedRevision" :can-publish="canPublish"
            :busy="busy" :publish-disabled="conflict" :withdraw-disabled="dirty || conflict" :publish-blocker="publishBlocker"
            :withdrawal="withdrawal" :error="message && i18n.t(message)" hide-badge @status="setStatus" />
        </CardFooter>
      </form>
    </Card>
  </div>
</template>
