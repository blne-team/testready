<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { lectureFeedbackKinds, lectureFeedbackLimits, newId, type LectureFeedbackKind } from '@testready/shared'
import { lectureFeedbackKindLabels as kindLabels } from '@/app/content/lectureFeedback'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldContent, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import { studyApi } from '../studyApi'

/**
 * The learner tells the site about a lecture: what kind of problem or suggestion it is, in their words, sent with where in
 * the lesson they are (`where`: the published revision, the page and the step on it). The site's owner reads it without
 * who sent it. A draft keeps one id until it is sent, so sending it again after a lost answer keeps it once.
 */
const props = defineProps<{ learningId: string; lectureId: string; where: { revision: number; page: number; step: number } }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const { busy, message: failed, failure, run } = useRequestTask()
/** Why the last send failed; a lecture published again since the learner opened it is read again before they send. */
const error = computed(() => failure.value?.code === 'lecture_changed' ? 'lectureFeedbackChanged' : failed.value)
const kind = ref<LectureFeedbackKind>('error')
const message = ref('')
let draftId = newId()
watch(open, visible => { if (visible) failed.value = null })

function send() {
  const text = message.value.trim()
  if (!text) return
  return run(async signal => {
    await studyApi.feedback(props.learningId, props.lectureId, draftId, { kind: kind.value, message: text, ...props.where }, signal)
    if (signal.aborted) return
    draftId = newId()
    message.value = ''
    kind.value = 'error'
    open.value = false
    toast.success(i18n.t('lectureFeedbackSent'))
  }, 'lectureFeedbackFailed')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <form class="grid gap-4" @submit.prevent="send">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('lectureFeedbackHeading') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('lectureFeedbackDescription', { page: i18n.n(where.page), step: i18n.n(where.step) }) }}</DialogDescription>
        </DialogHeader>
        <FieldSet :disabled="busy">
          <FieldLegend variant="label">{{ i18n.t('lectureFeedbackKind') }}</FieldLegend>
          <RadioGroup v-model="kind">
            <Field v-for="option in lectureFeedbackKinds" :key="option" orientation="horizontal">
              <RadioGroupItem :id="`lecture-feedback-${option}`" :value="option" />
              <FieldContent>
                <FieldLabel :for="`lecture-feedback-${option}`" class="font-normal">{{ i18n.t(kindLabels[option]) }}</FieldLabel>
              </FieldContent>
            </Field>
          </RadioGroup>
        </FieldSet>
        <Field>
          <FieldLabel for="lecture-feedback-message">{{ i18n.t('lectureFeedbackMessage') }}</FieldLabel>
          <Textarea id="lecture-feedback-message" v-model="message" rows="5" dir="auto" required :maxlength="lectureFeedbackLimits.messageChars"
            :disabled="busy" />
        </Field>
        <WorkspaceNotice v-if="error" :text="i18n.t(error)" tone="error" />
        <DialogFooter>
          <Button type="button" variant="outline" :disabled="busy" @click="open = false">{{ i18n.t('commonCancel') }}</Button>
          <Button type="submit" :disabled="busy || !message.trim()"><Spinner v-if="busy" />{{ i18n.t('lectureFeedbackSend') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
