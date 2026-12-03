<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { learningToolLimits, lessonLimits, type TutorGuideDraft } from '@exameow/shared'
import { manager } from '@/api/manager'
import MarkdownText from '@/components/common/MarkdownText.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{
  collectionId: string
  guide: TutorGuideDraft | null
  canWrite: boolean
  canPublish: boolean
  canTest: boolean
  refresh: (signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const instructions = ref('')
const question = ref('')
const explanation = ref('')
const dirty = computed(() => instructions.value.trim() !== (props.guide?.instructions ?? ''))

watch(() => props.guide?.revision, () => { instructions.value = props.guide?.instructions ?? '' }, { immediate: true })

function save() {
  void run(async signal => {
    await manager(signal).saveTutorGuide(props.collectionId, instructions.value.trim(), props.guide?.revision ?? null)
    await props.refresh(signal)
  }, 'managerSaved')
}

function status(action: 'publish' | 'withdraw') {
  if (!props.guide) return
  const { revision } = props.guide
  void run(async signal => {
    await manager(signal).tutorGuideStatus(props.collectionId, revision, action)
    await props.refresh(signal)
  }, action === 'publish' ? 'managerPublished' : 'lessonGuideWithdrawn')
}

function importGuide(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  void run(async signal => {
    if (file.size > lessonLimits.guide * 4) throw new Error('File is too large')
    const text = (await file.text()).trim()
    if (!text || text.length > lessonLimits.guide) throw new Error('Invalid guide length')
    if (!signal.aborted) {
      instructions.value = text
      explanation.value = ''
    }
  }, undefined, 'lessonGuideImportError')
}

function testGuide() {
  if (!instructions.value.trim() || !question.value.trim()) return
  explanation.value = ''
  void run(async signal => {
    const result = await manager(signal).previewTutorGuide(props.collectionId, instructions.value, question.value.trim(), i18n.locale)
    if (!signal.aborted) explanation.value = result.explanation
  }, undefined, 'workspaceAiExplanationError')
}
</script>

<template>
  <section class="workspace-panel workspace-stack min-w-0 grid-cols-1">
    <div>
      <h2 class="workspace-panel-title">{{ i18n.t('lessonGuide') }}</h2>
      <p class="mt-1 text-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('lessonGuideHelp') }}</p>
    </div>
    <form class="workspace-stack min-w-0 grid-cols-1" @submit.prevent="save">
      <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
        {{ i18n.t('lessonGuideInstructions') }}
        <textarea v-model="instructions" :readonly="!canWrite || busy" :maxlength="lessonLimits.guide" rows="6" class="input-outlined min-w-0 max-w-full" />
      </label>
      <label v-if="canWrite" class="grid min-w-0 grid-cols-1 gap-2 text-sm">
        {{ i18n.t('lessonGuideImport') }}
        <input type="file" class="min-w-0 max-w-full" accept=".md,.txt,text/markdown,text/plain" :disabled="busy" @change="importGuide" />
      </label>
      <div class="workspace-actions">
        <button v-if="canWrite" type="submit" class="btn-outlined" :disabled="busy || !dirty || !instructions.trim()">{{ i18n.t('lessonGuideSave') }}</button>
        <button v-if="canPublish && guide && guide.publishedRevision !== guide.revision" type="button" class="btn-filled"
          :disabled="busy || dirty" @click="status('publish')">{{ i18n.t('lessonGuidePublish') }}</button>
        <button v-if="canPublish && guide?.publishedRevision != null" type="button" class="btn-text" :disabled="busy"
          @click="status('withdraw')">{{ i18n.t('lessonGuideWithdraw') }}</button>
      </div>
    </form>
    <form v-if="canTest" class="workspace-stack min-w-0 grid-cols-1" @submit.prevent="testGuide">
      <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">
        {{ i18n.t('lessonGuideSample') }}
        <input v-model="question" :maxlength="learningToolLimits.queryChars" class="input-outlined min-w-0 max-w-full" />
      </label>
      <div><button type="submit" class="btn-outlined" :disabled="busy || !instructions.trim() || !question.trim()">{{ i18n.t('lessonGuideTest') }}</button></div>
      <div v-if="explanation" class="rounded-lg bg-[rgb(var(--md-surface-container-low))] p-4">
        <MarkdownText :text="explanation" tutor />
      </div>
    </form>
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" />
  </section>
</template>
