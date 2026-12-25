<script setup lang="ts">
import { useRouter } from 'vue-router'
import type { CollectionDetail } from '@testready/shared'
import { preparedCourse } from '@/app/content/courses'
import { useKept, useSave } from '@/app/requests/data'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import { teachApi } from '../api'
import CourseFields from './CourseFields.vue'

/** What a course says of itself, and deleting one that is empty and was never open. */
const props = defineProps<{ course: CollectionDetail; locked: boolean }>()
const i18n = useI18nStore()
const router = useRouter()
const kept = useKept()
const about = ({ title, summary, subjectId, revision }: CollectionDetail) => ({ title, summary, subjectId, revision })
const part = useEditedPart(() => about(props.course), {
  save: ({ revision: _read, ...value }, saved, signal) => teachApi.describe(props.course.id, value, saved.revision, signal),
  part: ({ collection }) => about(collection),
  current: refusal => (refusal.details as { current?: CollectionDetail }).current && about((refusal.details as { current: CollectionDetail }).current),
  onSaved: (_about, course) => kept.put(preparedCourse(props.course.id), course),
})
const { draft, busy } = part
const removing = useSave((_done: () => void, signal) => teachApi.remove(props.course.id, signal), {
  async onSaved(_gone, done) {
    done()
    await router.push({ name: 'teaching' })
    await kept.drop(preparedCourse(props.course.id))
  },
})
const empty = () => Object.values(props.course.counts).every(count => !count)
</script>

<template>
  <div class="grid max-w-3xl gap-8">
    <DraftForm :part="part" :valid="!!draft.title.trim()" :locked="locked"><CourseFields v-model="draft" :subjects="course.subjects" :disabled="busy || locked" /></DraftForm>
    <ConfirmAction v-if="!locked && course.state === 'draft' && empty()" destructive :title="i18n.t('teachDeleteCourse')" :target="course.title" :description="i18n.t('teachDeleteEffect')" :confirm-label="i18n.t('teachDeleteCourse')"
      :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" @confirm="removing.save">
      <Button type="button" variant="outline" class="justify-self-start text-destructive">{{ i18n.t('teachDeleteCourse') }}</Button>
    </ConfirmAction>
  </div>
</template>
