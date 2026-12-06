<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Sparkles, Trash2 } from '@lucide/vue'
import { canLearn, learningLimits, learningPlanLimits, lectureDraftLimits, newId, type LearningDraft } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Alert, AlertDescription, AlertTitle } from '@/ui/components/alert'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { syllabusLectures } from '../outline'
import { updateSyllabusLecture } from './syllabus'
import { lectureEditorRoute, managerCollectionRoute, overviewRoute } from '../routes'
import LearningSourcePicker from './LearningSourcePicker.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import SyllabusEditor from './SyllabusEditor.vue'
import TutorGuideEditor from './TutorGuideEditor.vue'
import { useAuthoringWorkspace } from './context'
import { authoring } from './api'

const workspace = useAuthoringWorkspace()
const i18n = useI18nStore()
const router = useRouter()
const session = useHostedSession()
const { busy, message, run } = useRequestTask()
/** How the last plan or batch of drafts ended, shown beside the planner. */
const plannerNotice = ref<MessageKey | null>(null)
const planner = useRequestTask()
const syllabus = ref<InstanceType<typeof SyllabusEditor>>()
const guideEditor = ref<InstanceType<typeof TutorGuideEditor>>()
const confirmingDrafts = ref(false)
const batchInstructions = ref('')
const batch = ref<{ done: number; total: number; title: string; stop: boolean }>()
const planBlocked = computed(() => dirty.value || busy.value || planner.busy.value || syllabus.value?.busy || guideEditor.value?.busy)
const account = computed(() => session.account!)
const learning = computed(() => workspace.value.learning)
const collectionId = computed(() => learning.value.collectionId)
const canWrite = computed(() => workspace.value.can.edit)
const canPreview = computed(() => workspace.value.can.previewGuide && !!session.account?.tutorModel)
const canPlan = computed(() => workspace.value.can.plan && !!session.account?.tutorModel)
const canOpen = computed(() => canLearn(account.value, 'learning.read') && (learning.value.owned || learning.value.publishedRevision !== null))
const managerCollection = computed(() => managerCollectionRoute(collectionId.value))
const instructions = ref('')
const planGaps = ref<string[]>([])
const draftsToReview = ref<{ id: string; title: string }[]>([])
let pendingPlan: { instructions: string; requestId: string } | undefined
const removing = ref(false)
const draft = ref<LearningDraft>(copyLearning(learning.value))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(learning.value))

function copyLearning(input: LearningDraft): LearningDraft {
  return { ...input, references: input.references.map(reference => ({ ...reference })) }
}

watch(learning, (next, previous) => {
  if (next.revision !== previous.revision || JSON.stringify(draft.value) === JSON.stringify(previous)) draft.value = copyLearning(next)
})

function save() {
  const { id, title, description, references, revision } = draft.value
  if (!title.trim() || !dirty.value) return
  return run(async signal => {
    const { learning } = await authoring.saveLearning(id, { title: title.trim(), description: description.trim(), references, revision }, signal)
    if (signal.aborted) return
    workspace.value = { ...workspace.value, learning }
    toast.success(i18n.t('managerSaved'))
  })
}

function status(action: 'publish' | 'withdraw', done?: () => void) {
  return run(async signal => {
    const { learning: saved } = await authoring.learningStatus(learning.value.id, learning.value.revision, action, signal)
    if (signal.aborted) return
    workspace.value = { ...workspace.value, learning: saved }
    done?.()
    toast.success(i18n.t('managerSaved'))
  })
}

function remove() {
  return run(async signal => {
    await authoring.remove('learnings', learning.value.id, signal)
    if (!signal.aborted) await router.push(learning.value.owned ? { name: 'learning' } : managerCollection.value)
  })
}

function plan() {
  if (planBlocked.value || !canPlan.value) return
  plannerNotice.value = null
  return planner.run(async signal => {
    const text = instructions.value.trim()
    if (!pendingPlan || pendingPlan.instructions !== text) pendingPlan = { instructions: text, requestId: newId() }
    planGaps.value = []
    try {
      const { workspace: planned, gaps } = await authoring.plan(learning.value.id, pendingPlan, signal)
      pendingPlan = undefined
      if (signal.aborted) return
      workspace.value = planned
      planGaps.value = gaps
      plannerNotice.value = 'learningPlanReady'
    } catch (error) {
      // A lost response may have saved the plan. Reuse its ID when retrying the same instructions.
      if (error instanceof HostedRequestError) pendingPlan = undefined
      throw error
    }
  }, 'learningPlanError')
}
async function draftAll() {
  if (planBlocked.value || !canPlan.value || !workspace.value.lectures.length) return
  confirmingDrafts.value = false
  draftsToReview.value = []
  const lectures = syllabusLectures(workspace.value.modules, workspace.value.lectures)
  const progress = { done: 0, total: lectures.length, title: '', stop: false }
  batch.value = progress
  const state = batch.value
  plannerNotice.value = null
  await planner.run(async signal => {
    for (const lecture of lectures) {
      if (state.stop || signal.aborted) break
      state.title = lecture.title
      const { lecture: drafted, unknown } = await authoring.draftLecture(lecture.id, batchInstructions.value.trim(), lecture.revision, signal)
      if (signal.aborted) return
      if (unknown.length) draftsToReview.value.push({ id: lecture.id, title: drafted.title })
      state.done++
      workspace.value = updateSyllabusLecture(workspace.value, drafted)
    }
    plannerNotice.value = state.stop && state.done < state.total ? 'lectureDraftStopped' : 'lectureDraftAllReady'
  }, 'lectureDraftError')
  batch.value = undefined
}
</script>

<template>
  <div class="grid min-w-0 gap-7">
    <DiscardChangesGuard :dirty="dirty" />
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere" v-bind="i18n.content">{{ learning.title }}</h1>
      <div class="flex flex-wrap gap-2">
        <Button v-if="!learning.owned" as-child variant="ghost"><RouterLink :to="managerCollection">{{ i18n.t('learningBackToCollection') }}</RouterLink></Button>
        <Button v-if="canOpen" as-child variant="outline"><RouterLink :to="overviewRoute(learning.id)">{{ i18n.t('learningOpen') }}</RouterLink></Button>
      </div>
    </header>
    <div class="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div class="grid min-w-0 gap-6">
        <SyllabusEditor ref="syllabus" v-model="workspace" :locked="planner.busy.value" />
        <Card v-if="canPlan">
          <form class="contents" @submit.prevent="plan">
            <CardHeader><CardTitle>{{ i18n.t('learningPlan') }}</CardTitle></CardHeader>
            <CardContent class="grid gap-3">
              <Field>
                <FieldLabel for="learning-plan">{{ i18n.t('learningPlanInstructions') }}</FieldLabel>
                <Textarea id="learning-plan" v-model="instructions" rows="4" :maxlength="learningPlanLimits.instructionsChars" :disabled="planner.busy.value" dir="auto" />
              </Field>
              <p v-if="planner.busy.value && !batch" role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />{{ i18n.t('learningPlanRunning') }}</p>
              <WorkspaceNotice v-if="planner.message.value" :text="i18n.t(planner.message.value)" tone="error" />
              <p v-else-if="plannerNotice" role="status" class="text-sm">{{ i18n.t(plannerNotice) }}</p>
              <Alert v-if="planGaps.length" role="status">
                <AlertTitle>{{ i18n.t('learningPlanGaps') }}</AlertTitle>
                <AlertDescription class="space-y-2">
                  <ul class="list-disc space-y-1 ps-5 wrap-anywhere" v-bind="i18n.content">
                    <li v-for="(gap, index) in planGaps" :key="index">{{ gap }}</li>
                  </ul>
                  <p>{{ i18n.t('learningPlanGapsHint') }}</p>
                </AlertDescription>
              </Alert>
              <Alert v-if="!batch && draftsToReview.length" role="status">
                <AlertTitle>{{ i18n.t('lectureDraftReviewTitle') }}</AlertTitle>
                <AlertDescription class="space-y-2">
                  <p>{{ i18n.t('lectureDraftReview') }}</p>
                  <ul class="list-disc space-y-1 ps-5 wrap-anywhere" v-bind="i18n.content">
                    <li v-for="lecture in draftsToReview" :key="lecture.id">
                      <RouterLink class="underline underline-offset-2" :to="lectureEditorRoute(learning.id, lecture.id, !learning.owned)">{{ lecture.title }}</RouterLink>
                    </li>
                  </ul>
                </AlertDescription>
              </Alert>
              <div v-if="batch" role="status" class="grid gap-1 text-sm text-muted-foreground">
                <p class="flex items-center gap-2"><Spinner />{{ i18n.t('lectureDraftAllProgress', { done: batch.done, total: batch.total }) }}</p>
                <p v-if="batch.title" class="ps-6 wrap-anywhere" v-bind="i18n.content">{{ batch.title }}</p>
              </div>
            </CardContent>
            <CardFooter class="flex flex-wrap gap-2">
              <Button type="submit" variant="outline" :disabled="planBlocked"><Sparkles aria-hidden="true" />{{ i18n.t('learningPlan') }}</Button>
              <Button v-if="batch" type="button" variant="outline" :disabled="batch.stop" @click="batch.stop = true">
                {{ i18n.t(batch.stop ? 'lectureDraftStopping' : 'lectureDraftStop') }}
              </Button>
              <Button v-else-if="workspace.lectures.length" type="button" variant="outline" :disabled="planBlocked" @click="confirmingDrafts = true">
                {{ i18n.t('lectureDraftAll') }}
              </Button>
            </CardFooter>
          </form>
        </Card>
      </div>
      <div class="grid min-w-0 gap-6">
        <Card>
          <form class="contents" @submit.prevent="save">
            <CardHeader><CardTitle>{{ i18n.t('learningDetails') }}</CardTitle></CardHeader>
            <CardContent class="grid gap-4">
              <Field>
                <FieldLabel for="learning-title">{{ i18n.t('learningName') }}</FieldLabel>
                <Input id="learning-title" v-model="draft.title" :maxlength="learningLimits.title" :readonly="!canWrite" :disabled="busy || planner.busy.value" required v-bind="i18n.content" />
              </Field>
              <Field>
                <FieldLabel for="learning-description">{{ i18n.t('learningDescription') }}</FieldLabel>
                <Textarea id="learning-description" v-model="draft.description" :maxlength="learningLimits.description" :readonly="!canWrite" :disabled="busy || planner.busy.value" v-bind="i18n.content" />
              </Field>
              <LearningSourcePicker v-model="draft.references" :materials="workspace.materials" :readonly="!canWrite || busy || planner.busy.value" />
              <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
            </CardContent>
            <CardFooter class="flex flex-wrap gap-2">
              <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="busy || planner.busy.value || !dirty || !draft.title.trim()">{{ i18n.t('learningSave') }}</Button>
              <Button v-if="canWrite && dirty" type="button" variant="ghost" :disabled="busy || planner.busy.value" @click="draft = copyLearning(learning)">
                {{ i18n.t('contentDiscard') }}
              </Button>
              <PublicationActions :revision="learning.revision" :published-revision="learning.publishedRevision" :can-publish="workspace.can.publish"
                :busy="busy || planner.busy.value" :publish-disabled="dirty" :withdraw-disabled="dirty" :error="message && i18n.t(message)" @status="status" />
              <Button v-if="learning.removable" type="button" variant="ghost" size="sm"
                :disabled="busy || planner.busy.value || dirty" @click="removing = true"><Trash2 aria-hidden="true" />{{ i18n.t('learningDelete') }}</Button>
            </CardFooter>
          </form>
        </Card>
        <TutorGuideEditor ref="guideEditor" :locked="planner.busy.value" :learning-id="learning.id" :guide="workspace.guide" @update:guide="workspace = { ...workspace, guide: $event }" :can-write="canWrite" :can-publish="workspace.can.publish"
          :can-test="canPreview" />
      </div>
    </div>
    <Dialog v-model:open="confirmingDrafts">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ i18n.t('lectureDraftAll') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('lectureDraftAllReplace') }}</DialogDescription>
        </DialogHeader>
        <form class="grid gap-4" @submit.prevent="draftAll">
          <Field>
            <FieldLabel for="lecture-batch-instructions">{{ i18n.t('lectureDraftInstructions') }}</FieldLabel>
            <Textarea id="lecture-batch-instructions" v-model="batchInstructions" :maxlength="lectureDraftLimits.instructionsChars" rows="4" v-bind="i18n.content" />
          </Field>
          <DialogFooter><Button type="submit" :disabled="planBlocked">{{ i18n.t('lectureDraftAll') }}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmAction destructive v-model:open="removing" :title="i18n.t('learningDeleteNamed', { title: learning.title })"
      :description="i18n.t('learningDeleteConfirm')" :confirm-label="i18n.t('learningDelete')"  :busy="busy" :error="message && i18n.t(message)" @confirm="remove" />
  </div>
</template>
