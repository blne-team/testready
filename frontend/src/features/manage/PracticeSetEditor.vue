<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { ArrowLeft, Plus } from '@lucide/vue'
import { draftQuestionChoices, newId, practiceSetLimits, QuestionType, type Question } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/ui/components/tabs'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager, type ResourceForm } from './api'
import PracticeQuestionFields from './PracticeQuestionFields.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import { draftStatus } from './draftStatus'
import { useManagerRoute } from './useManagerRoute'

/** Edits one practice set draft and publishes its saved revision as a release learners can practise. */
const props = defineProps<{ collectionId: string; resourceId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ saved: [id: string]; published: [] }>()
const i18n = useI18nStore()
const id = useId()
const { open } = useManagerRoute()
const { busy, message, run } = useRequestTask()
const draft = ref<ResourceForm>()
const saved = ref('')
const editor = ref<HTMLFormElement>()
const showErrors = ref(false)
const mode = ref<'edit' | 'preview'>(props.canWrite ? 'edit' : 'preview')
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value)
const valid = computed(() => !!draft.value?.title.trim() && draft.value.questions.every(question => question.stem.trim() && question.answer.trim() &&
  question.options.every(option => option.trim())))
const publishable = computed(() => !!draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision && !dirty.value)
const titleInvalid = computed(() => showErrors.value && !draft.value?.title.trim())
const status = computed(() => publishable.value ? 'practiceSetReadyToPublish' : draftStatus(draft.value?.revision ?? null, dirty.value))


function blankQuestion(): Question {
  return { id: newId(), type: QuestionType.SingleChoice, stem: '', options: Array.from({ length: draftQuestionChoices.min }, () => ''), answer: 'A', analysis: '' }
}

async function load(signal: AbortSignal, id = props.resourceId) {
  const { resource } = await manager(signal).resource(id)
  if (signal.aborted) return
  draft.value = resource
  saved.value = JSON.stringify(resource)
}

onMounted(() => {
  if (props.resourceId !== 'new') return void run(load, undefined, 'practiceSetUnavailable')
  draft.value = { id: newId(), collectionId: props.collectionId, title: '', questions: [blankQuestion()], revision: null, publishedRevision: null }
  saved.value = JSON.stringify(draft.value)
})

/** Marks the empty required fields and moves focus to the first, in the editor where they are shown. */
async function showInvalid() {
  showErrors.value = true
  mode.value = 'edit'
  await nextTick()
  editor.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}

function save() {
  const resource = draft.value
  if (!resource || !props.canWrite) return
  if (!valid.value) return void showInvalid()
  return run(async signal => {
    await manager(signal).saveResource(resource)
    await load(signal, resource.id)
    if (signal.aborted) return
    emit('saved', resource.id)
    toast.success(i18n.t('practiceSetSaved'))
    if (props.resourceId === 'new') await open({ resource: resource.id }, { replace: true })
  })
}

function publish() {
  const resource = draft.value
  if (!resource || resource.revision === null || !publishable.value || !props.canPublish) return
  const revision = resource.revision
  return run(async signal => {
    await manager(signal).publishResource(resource.id, revision)
    await load(signal)
    if (signal.aborted) return
    emit('published')
    toast.success(i18n.t('practiceSetPublished'))
  })
}

function back() {
  void open({ resource: undefined })
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <Button variant="ghost" size="sm" type="button" class="-ms-2 justify-self-start" @click="back">
      <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('managerResources') }}
    </Button>
    <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)" />
    <div v-else-if="!draft" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
      <Skeleton class="h-40 w-full" />
      <Skeleton class="h-64 w-full" />
    </div>
    <form v-else ref="editor" class="grid min-w-0 gap-4" novalidate @submit.prevent="save">
      <DiscardChangesGuard :dirty="canWrite && dirty" />
      <Card>
        <CardHeader>
          <CardTitle class="text-lg wrap-break-word">{{ draft.title.trim() || i18n.t('managerNewResource') }}</CardTitle>
          <CardDescription>{{ i18n.t('practiceSetQuestionCount', { n: draft.questions.length }) }}</CardDescription>
          <CardAction><PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" /></CardAction>
        </CardHeader>
        <CardContent>
          <fieldset class="grid min-w-0 gap-4" :disabled="busy || !canWrite">
            <Field :data-invalid="titleInvalid || undefined">
              <FieldLabel :for="id + '-title'">{{ i18n.t('managerResourceTitle') }}</FieldLabel>
              <Input :id="id + '-title'" v-model="draft.title" :maxlength="practiceSetLimits.title" required
                :aria-invalid="titleInvalid" :aria-describedby="titleInvalid ? id + '-title-error' : undefined" />
              <FieldError v-if="titleInvalid" :id="id + '-title-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>
          </fieldset>
        </CardContent>
      </Card>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <Tabs v-if="canWrite" v-model="mode">
          <TabsList>
            <TabsTrigger value="edit" class="px-3">{{ i18n.t('managerEdit') }}</TabsTrigger>
            <TabsTrigger value="preview" class="px-3">{{ i18n.t('managerPreview') }}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button v-if="canWrite && mode === 'edit'" variant="outline" type="button" :disabled="busy || draft.questions.length >= practiceSetLimits.questions"
          @click="draft.questions.push(blankQuestion())">
          <Plus aria-hidden="true" />{{ i18n.t('managerAddQuestion') }}
        </Button>
      </div>

      <div v-if="mode === 'preview'" class="grid min-w-0 gap-3">
        <QuestionCard v-for="(question, index) in draft.questions" :key="question.id" :question="question" :question-number="index + 1"
          :user-answer="null" :is-correct="null" submitted />
      </div>
      <fieldset v-else class="grid min-w-0 gap-4" :disabled="busy">
        <PracticeQuestionFields v-for="(question, index) in draft.questions" :key="question.id" v-model="draft.questions[index]!"
          :position="index + 1" :total="draft.questions.length" :removable="draft.questions.length > 1" :disabled="busy" :show-errors="showErrors"
          @remove="draft.questions.splice(index, 1)" />
      </fieldset>

      <WorkspaceNotice v-if="showErrors && !valid" tone="error" :text="i18n.t('managerInvalid')" />
      <WorkspaceNotice v-else-if="message" tone="error" :text="i18n.t(message)" />
      <div v-if="canWrite || canPublish"
        class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10 md:shadow-sm">
        <Button v-if="canWrite" type="submit" :disabled="busy || (draft.revision !== null && !dirty)"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}</Button>
        <PublicationActions :revision="draft.revision" :published-revision="draft.publishedRevision"
          :can-publish="canPublish" :busy="busy" :publish-disabled="!publishable" publish-label="managerPublishResource"
          :withdrawal="false" hide-badge @status="publish" />
        <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(status) }}</span>
      </div>
    </form>
  </div>
</template>
