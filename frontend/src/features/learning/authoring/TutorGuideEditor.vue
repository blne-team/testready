<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { FlaskConical } from '@lucide/vue'
import { learningToolLimits, learningLimits, type TutorGuideDraft } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { authoring } from './api'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'

/** The learning's tutor guide: teaching instructions the tutor follows once published, and a draft test run. */
const props = defineProps<{ learningId: string; canWrite: boolean; canPublish: boolean; canTest: boolean; locked: boolean }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const preview = useRequestTask()
defineExpose({ busy })
const guide = defineModel<TutorGuideDraft | null>('guide', { required: true })
const guideFileBytes = learningLimits.guide * 4
const instructions = ref('')
const question = ref('')
const explanation = ref('')
const dirty = computed(() => instructions.value.trim() !== (guide.value?.instructions ?? ''))

watch(() => guide.value?.revision, () => { instructions.value = guide.value?.instructions ?? '' }, { immediate: true })

function save() {
  if (props.locked || !props.canWrite || !dirty.value || !instructions.value.trim()) return
  return run(async signal => {
    const { guide: saved } = await authoring.saveGuide(props.learningId, instructions.value.trim(), guide.value?.revision ?? null, signal)
    if (signal.aborted) return
    guide.value = saved
    toast.success(i18n.t('tutorGuideSaved'))
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const current = guide.value
  if (props.locked || !current || !props.canPublish) return
  return run(async signal => {
    const { guide: saved } = await authoring.guideStatus(props.learningId, current.revision, action, signal)
    if (signal.aborted) return
    guide.value = saved
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'tutorGuidePublished' : 'tutorGuideWithdrawn'))
  })
}

function importGuide(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  return run(async signal => {
    if (file.size > guideFileBytes) throw new Error('The guide file is too large')
    const text = (await file.text()).trim()
    if (!text || text.length > learningLimits.guide) throw new Error('The guide must have between 1 and the maximum number of characters')
    if (!signal.aborted) instructions.value = text
  }, 'tutorGuideImportError')
}

function testGuide() {
  if (!props.canTest || !instructions.value.trim() || !question.value.trim()) return
  explanation.value = ''
  return preview.run(async signal => {
    const result = await authoring.previewGuide(props.learningId, instructions.value, question.value.trim(), i18n.locale, signal)
    if (!signal.aborted) explanation.value = result.explanation
  }, 'workspaceAiExplanationError')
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
          <fieldset class="min-w-0" :disabled="locked || busy">
            <FieldGroup>
              <Field>
                <FieldLabel :for="id + '-instructions'">{{ i18n.t('tutorGuideInstructions') }}</FieldLabel>
                <Textarea :id="id + '-instructions'" v-model="instructions" rows="10" class="max-h-[60svh]" :readonly="!canWrite" :maxlength="learningLimits.guide"
                  :aria-describedby="id + '-count'" />
                <FieldDescription :id="id + '-count'" class="tabular-nums">{{ i18n.t('contentCount', { used: instructions.length, limit: learningLimits.guide }) }}</FieldDescription>
              </Field>
              <Field v-if="canWrite">
                <FieldLabel :for="id + '-import'">{{ i18n.t('tutorGuideImport') }}</FieldLabel>
                <Input :id="id + '-import'" type="file" accept=".md,.txt,text/markdown,text/plain" @change="importGuide" />
              </Field>
            </FieldGroup>
          </fieldset>
          <WorkspaceNotice v-if="message" class="mt-4" tone="error" :text="i18n.t(message, { characters: i18n.formatNumber(learningLimits.guide) })" />
        </CardContent>
        <CardFooter v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 border-t">
          <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="locked || busy || !dirty || !instructions.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('tutorGuideSave') }}</Button>
          <PublicationActions v-if="guide" :revision="guide.revision" :published-revision="guide.publishedRevision"
            :can-publish="canPublish" :busy="locked || busy" :publish-disabled="dirty" publish-label="tutorGuidePublish" hide-badge
            :withdrawal="{ label: 'tutorGuideWithdraw', description: 'tutorGuideWithdrawEffect' }"
            :error="message && i18n.t(message)" @status="setStatus" />
        </CardFooter>
      </form>
    </Card>

    <Card v-if="canTest">
      <form class="contents" @submit.prevent="testGuide">
        <CardHeader>
          <CardTitle class="text-base">{{ i18n.t('tutorGuideTestTitle') }}</CardTitle>
          <CardDescription>{{ i18n.t('tutorGuideTestHint') }}</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-4">
          <Field>
            <FieldLabel :for="id + '-question'">{{ i18n.t('tutorGuideSample') }}</FieldLabel>
            <Input :id="id + '-question'" v-model="question" :maxlength="learningToolLimits.queryChars" :disabled="preview.busy.value" />
          </Field>
          <WorkspaceNotice v-if="preview.message.value" tone="error" :text="i18n.t(preview.message.value)" />
          <div v-if="explanation" class="rounded-lg border bg-muted/40 p-4" aria-live="polite">
            <MarkdownText :text="explanation" tutor />
          </div>
        </CardContent>
        <CardFooter class="border-t">
          <Button type="submit" variant="outline" :disabled="preview.busy.value || !instructions.trim() || !question.trim()">
            <Spinner v-if="preview.busy.value" aria-hidden="true" /><FlaskConical v-else aria-hidden="true" />{{ i18n.t('tutorGuideTest') }}
          </Button>
        </CardFooter>
      </form>
    </Card>
  </div>
</template>
