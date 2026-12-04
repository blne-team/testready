<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { FlaskConical } from '@lucide/vue'
import { learningToolLimits, lessonLimits } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import ConfirmAction from './ConfirmAction.vue'
import PublicationBadge from './PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import type { useLessonWorkspace } from './useLessonWorkspace'

/** The collection's tutor guide: teaching instructions the tutor follows once published, and a draft test run. */
const props = defineProps<{ collectionId: string; lessons: ReturnType<typeof useLessonWorkspace>; canWrite: boolean; canPublish: boolean; canTest: boolean }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const preview = useRequestTask(() => emit('denied'))
const { workspace } = props.lessons
const guide = computed(() => workspace.value?.guide ?? null)
const instructions = ref('')
const question = ref('')
const explanation = ref('')
const dirty = computed(() => instructions.value.trim() !== (guide.value?.instructions ?? ''))

watch(() => guide.value?.revision, () => { instructions.value = guide.value?.instructions ?? '' }, { immediate: true })

function reload(signal: AbortSignal) {
  return props.lessons.refresh(signal)
}

function save() {
  if (!props.canWrite || !dirty.value || !instructions.value.trim()) return
  return run(async signal => {
    await manager(signal).saveTutorGuide(props.collectionId, instructions.value.trim(), guide.value?.revision ?? null)
    await reload(signal)
    if (!signal.aborted) toast.success(i18n.t('lessonGuideSaved'))
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const current = guide.value
  if (!current || !props.canPublish) return
  return run(async signal => {
    await manager(signal).tutorGuideStatus(props.collectionId, current.revision, action)
    await reload(signal)
    if (signal.aborted) return
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'lessonGuidePublished' : 'lessonGuideWithdrawn'))
  })
}

function importGuide(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  return run(async signal => {
    if (file.size > lessonLimits.guide * 4) throw new Error('The guide file is too large')
    const text = (await file.text()).trim()
    if (!text || text.length > lessonLimits.guide) throw new Error('The guide must have between 1 and the maximum number of characters')
    if (!signal.aborted) instructions.value = text
  }, undefined, 'lessonGuideImportError')
}

function testGuide() {
  if (!instructions.value.trim() || !question.value.trim()) return
  explanation.value = ''
  return preview.run(async signal => {
    const result = await manager(signal).previewTutorGuide(props.collectionId, instructions.value, question.value.trim(), i18n.locale)
    if (!signal.aborted) explanation.value = result.explanation
  }, undefined, 'workspaceAiExplanationError')
}
</script>

<template>
  <WorkspaceNotice v-if="!workspace && lessons.message.value" tone="error" :text="i18n.t(lessons.message.value)">
    <Button variant="outline" size="sm" type="button" :disabled="lessons.busy.value" @click="lessons.run(reload)">{{ i18n.t('savedRetry') }}</Button>
  </WorkspaceNotice>
  <Skeleton v-else-if="!workspace" class="h-80 w-full max-w-3xl" />
  <div v-else class="grid max-w-3xl min-w-0 gap-6">
    <DiscardChangesGuard :dirty="canWrite && dirty" />
    <Card>
      <form class="contents" @submit.prevent="save">
        <CardHeader>
          <CardTitle>{{ i18n.t('lessonGuide') }}</CardTitle>
          <CardDescription>{{ i18n.t('lessonGuideHelp') }}</CardDescription>
          <CardAction v-if="guide"><PublicationBadge :revision="guide.revision" :published-revision="guide.publishedRevision" /></CardAction>
        </CardHeader>
        <CardContent>
          <fieldset class="min-w-0" :disabled="busy">
            <FieldGroup>
              <Field>
                <FieldLabel :for="id + '-instructions'">{{ i18n.t('lessonGuideInstructions') }}</FieldLabel>
                <Textarea :id="id + '-instructions'" v-model="instructions" rows="10" class="max-h-[60svh]" :readonly="!canWrite" :maxlength="lessonLimits.guide"
                  :aria-describedby="id + '-count'" />
                <FieldDescription :id="id + '-count'" class="tabular-nums">{{ i18n.t('contentCount', { used: instructions.length, limit: lessonLimits.guide }) }}</FieldDescription>
              </Field>
              <Field v-if="canWrite">
                <FieldLabel :for="id + '-import'">{{ i18n.t('lessonGuideImport') }}</FieldLabel>
                <Input :id="id + '-import'" type="file" accept=".md,.txt,text/markdown,text/plain" @change="importGuide" />
              </Field>
            </FieldGroup>
          </fieldset>
          <WorkspaceNotice v-if="message" class="mt-4" tone="error" :text="i18n.t(message)" />
        </CardContent>
        <CardFooter v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 border-t">
          <Button v-if="canWrite" type="submit" :disabled="busy || !dirty || !instructions.trim()"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('lessonGuideSave') }}</Button>
          <Button v-if="canPublish && guide && guide.publishedRevision !== guide.revision" variant="outline" type="button" :disabled="busy || dirty"
            @click="setStatus('publish')">{{ i18n.t('lessonGuidePublish') }}</Button>
          <ConfirmAction v-if="canPublish && guide?.publishedRevision != null" :title="i18n.t('lessonGuideWithdraw')" :description="i18n.t('lessonGuideWithdrawEffect')"
            :confirm-label="i18n.t('lessonGuideWithdraw')" destructive :busy="busy" :error="message && i18n.t(message)" @confirm="done => setStatus('withdraw', done)">
            <Button variant="ghost" type="button" :disabled="busy">{{ i18n.t('lessonGuideWithdraw') }}</Button>
          </ConfirmAction>
        </CardFooter>
      </form>
    </Card>

    <Card v-if="canTest">
      <form class="contents" @submit.prevent="testGuide">
        <CardHeader>
          <CardTitle class="text-base">{{ i18n.t('lessonGuideTestTitle') }}</CardTitle>
          <CardDescription>{{ i18n.t('lessonGuideTestHint') }}</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-4">
          <Field>
            <FieldLabel :for="id + '-question'">{{ i18n.t('lessonGuideSample') }}</FieldLabel>
            <Input :id="id + '-question'" v-model="question" :maxlength="learningToolLimits.queryChars" :disabled="preview.busy.value" />
          </Field>
          <WorkspaceNotice v-if="preview.message.value" tone="error" :text="i18n.t(preview.message.value)" />
          <div v-if="explanation" class="rounded-lg border bg-muted/40 p-4" aria-live="polite">
            <MarkdownText :text="explanation" tutor />
          </div>
        </CardContent>
        <CardFooter class="border-t">
          <Button type="submit" variant="outline" :disabled="preview.busy.value || !instructions.trim() || !question.trim()">
            <Spinner v-if="preview.busy.value" aria-hidden="true" /><FlaskConical v-else aria-hidden="true" />{{ i18n.t('lessonGuideTest') }}
          </Button>
        </CardFooter>
      </form>
    </Card>
  </div>
</template>
