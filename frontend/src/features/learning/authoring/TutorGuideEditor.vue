<script setup lang="ts">
import { computed, useId } from 'vue'
import { toast } from 'vue-sonner'
import { learningLimits, type TutorGuideDraft } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import FilePicker from '@/ui/FilePicker.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { authoring } from './api'
import TutorTrial from '@/tutor/TutorTrial.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'

/** The learning's tutor guide: teaching instructions the tutor follows once published, and a draft test run. */
const props = defineProps<{ learningId: string; canWrite: boolean; canPublish: boolean; canTest: boolean }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const guide = defineModel<TutorGuideDraft | null>('guide', { required: true })
/** The most bytes a character takes in a UTF-8 file: a guide file larger than its characters can take is not read. */
const utf8BytesPerChar = 3
const guideFileBytes = learningLimits.guide * utf8BytesPerChar
const { draft: instructions, dirty, commit } = useDraft(() => guide.value?.instructions ?? '')
/** The draft to try: the guide as edited, once it has any text. */
const trial = computed(() => instructions.value.trim() ? { guide: { learningId: props.learningId, instructions: instructions.value } } : null)

function save() {
  if (!props.canWrite || !dirty.value || !instructions.value.trim()) return
  return run(async signal => {
    const { guide: saved } = await authoring.saveGuide(props.learningId, instructions.value.trim(), guide.value?.revision ?? null, signal)
    if (signal.aborted) return
    guide.value = saved
    commit(saved.instructions)
    toast.success(i18n.t('tutorGuideSaved'))
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const current = guide.value
  if (!current || !props.canPublish) return
  return run(async signal => {
    const { guide: saved } = await authoring.guideStatus(props.learningId, current.revision, action, signal)
    if (signal.aborted) return
    guide.value = saved
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'tutorGuidePublished' : 'tutorGuideWithdrawn'))
  })
}

function importGuide(file: File) {
  return run(async signal => {
    const text = file.size > guideFileBytes ? '' : (await file.text()).trim()
    if (signal.aborted) return
    if (text && text.length <= learningLimits.guide) instructions.value = text
    else message.value = { key: 'tutorGuideImportError', named: { characters: i18n.t('tutorGuideImportCharacters', { n: i18n.n(learningLimits.guide) }, learningLimits.guide) } }
  }, 'workspaceFileUnreadable')
}
</script>

<template>
  <div class="grid max-w-3xl min-w-0 gap-6">
    <DiscardChangesGuard :dirty="canWrite && dirty" />
    <Card>
      <form class="contents" @submit.prevent="save">
        <CardHeader>
          <CardTitle>{{ i18n.t('tutorGuide') }}</CardTitle>
          <CardDescription>{{ i18n.t('tutorGuideHelp') }}</CardDescription>
          <CardAction v-if="guide && canPublish"><PublicationBadge :revision="guide.revision" :published-revision="guide.publishedRevision" /></CardAction>
        </CardHeader>
        <CardContent>
          <fieldset class="min-w-0" :disabled="busy">
            <FieldGroup>
              <Field>
                <FieldLabel :for="id + '-instructions'">{{ i18n.t('tutorGuideInstructions') }}</FieldLabel>
                <Textarea :id="id + '-instructions'" v-model="instructions" rows="10" class="max-h-[60svh]" :readonly="!canWrite" :maxlength="learningLimits.guide"
                  :aria-describedby="id + '-count'" />
                <FieldDescription :id="id + '-count'" class="tabular-nums">{{ i18n.t('contentCount', { used: instructions.length, limit: learningLimits.guide }) }}</FieldDescription>
              </Field>
              <FilePicker v-if="canWrite" accept=".md,.txt,text/markdown,text/plain" size="sm" class="justify-self-start"
                :label="i18n.t('tutorGuideImport')" :disabled="busy" @select="importGuide" />
            </FieldGroup>
          </fieldset>
          <WorkspaceNotice v-if="message" class="mt-4" tone="error" :text="i18n.t(message)" />
        </CardContent>
        <CardFooter v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 border-t">
          <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="busy || !dirty || !instructions.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('tutorGuideSave') }}</Button>
          <PublicationActions v-if="guide" :revision="guide.revision" :published-revision="guide.publishedRevision"
            :can-publish="canPublish" :busy="busy" :publish-disabled="dirty" publish-label="tutorGuidePublish" hide-badge
            :withdrawal="{ label: 'tutorGuideWithdraw', description: 'tutorGuideWithdrawEffect' }"
            :error="message && i18n.t(message)" @status="setStatus" />
        </CardFooter>
      </form>
    </Card>

    <Card v-if="canTest">
      <CardHeader>
        <CardTitle class="text-base">{{ i18n.t('tutorGuideTestTitle') }}</CardTitle>
        <CardDescription>{{ i18n.t('tutorGuideTestHint') }}</CardDescription>
      </CardHeader>
      <CardContent>
        <TutorTrial :draft="trial" />
      </CardContent>
    </Card>
  </div>
</template>
