<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Trash2 } from '@lucide/vue'
import { canLearn, learningLimits } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { managerCollectionRoute, overviewRoute } from '../routes'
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
const account = computed(() => session.account!)
const learning = computed(() => workspace.value.learning)
const collectionId = computed(() => learning.value.collectionId)
const canWrite = computed(() => workspace.value.can.edit)
const canPreview = computed(() => workspace.value.can.previewGuide && !!session.account?.tutorModel)
const canOpen = computed(() => canLearn(account.value, 'learning.read') && (learning.value.owned || learning.value.publishedRevision !== null))
const managerCollection = computed(() => managerCollectionRoute(collectionId.value))
const removing = ref(false)
const { draft, dirty, reset, commit } = useDraft(learning)

function save() {
  const { id, title, description, references, revision } = draft.value
  if (!title.trim() || !dirty.value) return
  return run(async signal => {
    const { learning } = await authoring.saveLearning(id, { title: title.trim(), description: description.trim(), references, revision }, signal)
    if (signal.aborted) return
    workspace.value = { ...workspace.value, learning }
    commit(learning)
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
        <SyllabusEditor v-model="workspace" />
      </div>
      <div class="grid min-w-0 gap-6">
        <Card>
          <form class="contents" @submit.prevent="save">
            <CardHeader><CardTitle>{{ i18n.t('learningDetails') }}</CardTitle></CardHeader>
            <CardContent class="grid gap-4">
              <Field>
                <FieldLabel for="learning-title">{{ i18n.t('learningName') }}</FieldLabel>
                <Input id="learning-title" v-model="draft.title" :maxlength="learningLimits.title" :readonly="!canWrite" :disabled="busy" required v-bind="i18n.content" />
              </Field>
              <Field>
                <FieldLabel for="learning-description">{{ i18n.t('learningDescription') }}</FieldLabel>
                <Textarea id="learning-description" v-model="draft.description" :maxlength="learningLimits.description" :readonly="!canWrite" :disabled="busy" v-bind="i18n.content" />
              </Field>
              <LearningSourcePicker v-model="draft.references" :readonly="!canWrite || busy" />
              <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
            </CardContent>
            <CardFooter class="flex flex-wrap gap-2">
              <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="busy || !dirty || !draft.title.trim()">{{ i18n.t('learningSave') }}</Button>
              <Button v-if="canWrite && dirty" type="button" variant="ghost" :disabled="busy" @click="reset">
                {{ i18n.t('commonDiscardChanges') }}
              </Button>
              <PublicationActions :revision="learning.revision" :published-revision="learning.publishedRevision" :can-publish="workspace.can.publish"
                :busy="busy" :publish-disabled="dirty" :withdraw-disabled="dirty" :error="message && i18n.t(message)" @status="status" />
              <Button v-if="learning.removable" type="button" variant="ghost" size="sm"
                :disabled="busy || dirty" @click="removing = true"><Trash2 aria-hidden="true" />{{ i18n.t('learningDelete') }}</Button>
            </CardFooter>
          </form>
        </Card>
        <TutorGuideEditor :learning-id="learning.id" :guide="workspace.guide" @update:guide="workspace = { ...workspace, guide: $event }" :can-write="canWrite" :can-publish="workspace.can.publish"
          :can-test="canPreview" />
      </div>
    </div>
    <ConfirmAction destructive v-model:open="removing" :title="i18n.t('learningDeleteNamed', { title: learning.title })"
      :description="i18n.t('learningDeleteConfirm')" :confirm-label="i18n.t('learningDelete')"  :busy="busy" :error="message && i18n.t(message)" @confirm="remove" />
  </div>
</template>
