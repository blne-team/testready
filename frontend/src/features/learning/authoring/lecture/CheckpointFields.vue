<script setup lang="ts">
import { computed, useId } from 'vue'
import type { LearningWorkspace, LectureInput } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import CheckpointQuestions from './CheckpointQuestions.vue'

/** What a lecture asks once it is over: questions of one published practice set of the course, at the version they were chosen from. */
const props = defineProps<{ workspace: LearningWorkspace; readonly?: boolean; submitted?: boolean }>()
const practice = defineModel<LectureInput['practice']>({ required: true })
const i18n = useI18nStore()
const id = useId()
const latest = computed(() => props.workspace.practiceSets.find(({ setId }) => setId === practice.value?.setId))
/** The set as the lecture has it: a newer version of it, or none, may be published by now. */
const outdated = computed(() => !!practice.value && latest.value?.version !== practice.value.version)
function choose(setId: unknown) {
  const set = props.workspace.practiceSets.find(set => set.setId === setId)
  practice.value = set ? { setId: set.setId, version: set.version, questionIds: [] } : null
}
</script>

<template>
  <div class="grid gap-4">
    <Field class="[&_[data-slot=native-select-wrapper]]:w-full">
      <FieldLabel :for="id">{{ i18n.t('lecturePracticeSet') }}</FieldLabel>
      <NativeSelect :id="id" :model-value="practice?.setId ?? ''" :disabled="readonly" @update:model-value="choose">
        <NativeSelectOption value="">{{ i18n.t('lectureNoPracticeSet') }}</NativeSelectOption>
        <NativeSelectOption v-if="practice && !latest" :value="practice.setId">{{ i18n.t('checkpointSetGone') }}</NativeSelectOption>
        <NativeSelectOption v-for="set in workspace.practiceSets" :key="set.setId" :value="set.setId" :lang="i18n.contentLocale">{{ set.title }}</NativeSelectOption>
      </NativeSelect>
      <FieldDescription v-if="!workspace.practiceSets.length">{{ i18n.t('lecturePracticeNone') }}</FieldDescription>
    </Field>
    <WorkspaceNotice v-if="practice && latest && outdated" :text="i18n.t('checkpointNewer')">
      <Button v-if="!readonly" type="button" size="sm" variant="outline" class="pointer-coarse:h-11" @click="practice = { ...practice, version: latest.version }">{{ i18n.t('checkpointUseNewer') }}</Button>
    </WorkspaceNotice>
    <template v-if="practice">
      <CheckpointQuestions :key="`${practice.setId}:${practice.version}`" v-model="practice.questionIds" :learning-id="workspace.learning.id" :set="practice" :readonly="readonly" />
      <FieldError v-if="submitted && !practice.questionIds.length">{{ i18n.t('checkpointEmpty') }}</FieldError>
    </template>
  </div>
</template>
