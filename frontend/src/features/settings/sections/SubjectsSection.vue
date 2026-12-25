<script setup lang="ts">
import { computed, nextTick } from 'vue'
import { ChevronDown, ChevronUp, Plus, X } from '@lucide/vue'
import { courseLimits, newId, type OrganizationSettings } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useI18nStore } from '@/i18n/store'
import MovingList from '@/ui/lists/MovingList.vue'
import { Button } from '@/ui/components/button'
import { FieldError } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { useSection } from '../useSettings'

/** What the organization's courses are about, in its own words and order: Explore lists them so, and a course names one. */
const props = defineProps<{ saved: OrganizationSettings['subjects'] }>()
const i18n = useI18nStore()
const section = useSection('subjects', () => props.saved)
const { draft, busy } = section
const nameOf = (name: string) => name.trim().toLowerCase()
const wrong = computed(() => new Set(draft.value.flatMap(({ id, name }, index) => !name.trim() || draft.value.some((other, at) => at < index && nameOf(other.name) === nameOf(name)) ? [id] : [])))

const inputOf = (id: string) => document.getElementById(`subject-${id}`)
async function add() {
  const id = newId()
  draft.value.push({ id, name: '' })
  await nextTick()
  inputOf(id)?.focus()
}
function move(from: number, by: number) {
  const [row] = draft.value.splice(from, 1)
  draft.value.splice(from + by, 0, row!)
}
</script>

<template>
  <DraftForm v-slot="{ submitted }" :part="section" :valid="!wrong.size">
    <p class="text-sm text-muted-foreground">{{ i18n.t('settingsSubjectsIntro') }}</p>
    <MovingList v-if="draft.length">
      <li v-for="(subject, index) in draft" :key="subject.id" class="grid gap-1 py-2">
        <div class="flex items-center gap-1">
          <Input :id="`subject-${subject.id}`" v-model="subject.name" dir="auto" class="min-w-0 flex-1" autocomplete="off" :maxlength="courseLimits.subjectName" :disabled="busy"
            :aria-label="i18n.t('settingsSubjectName', { n: i18n.n(index + 1) })" :aria-invalid="submitted && wrong.has(subject.id)" :aria-describedby="submitted && wrong.has(subject.id) ? `subject-${subject.id}-wrong` : undefined" @keydown.enter.prevent="add" />
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="busy || !index" :aria-label="i18n.t('learningMoveUp', { title: subject.name })" @click="move(index, -1)"><ChevronUp aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="busy || index === draft.length - 1" :aria-label="i18n.t('learningMoveDown', { title: subject.name })" @click="move(index, 1)"><ChevronDown aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="busy" :aria-label="i18n.t('settingsSubjectRemove', { name: subject.name })" @click="draft.splice(index, 1)"><X aria-hidden="true" /></Button>
        </div>
        <FieldError v-if="submitted && wrong.has(subject.id)" :id="`subject-${subject.id}-wrong`">{{ i18n.t('settingsSubjectWrong') }}</FieldError>
      </li>
    </MovingList>
    <Button v-if="draft.length < courseLimits.subjects" type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" :disabled="busy" @click="add"><Plus aria-hidden="true" />{{ i18n.t('settingsSubjectAdd') }}</Button>
  </DraftForm>
</template>
