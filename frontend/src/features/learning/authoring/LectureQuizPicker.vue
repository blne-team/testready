<script setup lang="ts">
import { ref, watch } from 'vue'
import type { CatalogVersion, LearningWorkspace, QuizQuestionRef } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import BankQuestionPicker from './BankQuestionPicker.vue'
import type { BankQuestions } from './useBankQuestions'

const props = defineProps<{ bank: BankQuestions; banks: LearningWorkspace['banks']; current?: QuizQuestionRef }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ select: [question: QuizQuestionRef] }>()
const i18n = useI18nStore()
const edition = ref<CatalogVersion | null>(null)
const selected = ref<string>()
watch(open, shown => {
  if (!shown) return
  edition.value = props.current ?? (props.banks.length === 1 ? props.banks[0]! : null)
  selected.value = props.current?.id
})

function choose() {
  if (!edition.value || !selected.value) return
  const { slug, version } = edition.value
  emit('select', { slug, version, id: selected.value })
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{{ i18n.t(current ? 'lectureChangeQuestion' : 'lectureAddQuiz') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('lectureQuizPickerDescription') }}</DialogDescription>
      </DialogHeader>
      <BankQuestionPicker v-if="open" :bank="bank" :editions="banks" :edition="edition" :selected="selected ? [selected] : []"
        :limit="1" single @edition="edition = $event; selected = undefined" @toggle="selected = $event.id" />
      <DialogFooter><Button :disabled="!selected || !edition" @click="choose">{{ i18n.t(current ? 'learningSave' : 'lectureAddQuiz') }}</Button></DialogFooter>
    </DialogContent>
  </Dialog>
</template>
