<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ExternalLink } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { browserView, isSourceUrl, materialLimits, materialViewOf, type MaterialFile, type MaterialSection } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { materialFileUrl } from '@/app/content/materials'
import { preparedCourse } from '@/app/content/courses'
import { useKept, useRead } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/controls/DiscardChangesGuard.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import PageSection from '@/ui/page/PageSection.vue'
import StepTrack from '@/ui/page/StepTrack.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import RecordActions from '../records/RecordActions.vue'
import RecordStanding from '../records/RecordStanding.vue'
import { useActs } from '../records/useRecord'
import { editOf, materialsApi, newSection, type MaterialEdit, type MaterialRecord } from './api'
import LinkedSets from './LinkedSets.vue'
import OriginalFile from './OriginalFile.vue'
import SectionList from './SectionList.vue'

/**
 * A material being prepared. A new one begins with its file: the text read from it, or written here, is checked with how
 * the material is cited, saved as a draft, and published. Learners go on reading what was published until the next time.
 */
const props = defineProps<{ record: MaterialRecord; read: Pick<ReturnType<typeof useRead>, 'message' | 'busy' | 'retry'> }>()
const i18n = useI18nStore()
const [route, router] = [useRoute(), useRouter()]
const id = useId()
const kept = useKept()
const keep = (now: MaterialRecord) => kept.put(materialsApi.one(props.record.id), now)
const { value: found, message: courseMessage, busy: courseBusy, retry: readCourse } = useRead(() => preparedCourse(props.record.collectionId))
const course = computed(() => found.value?.collection)

/** Not saved yet, so what may be done with it is what may be done in its course. */
const fresh = computed(() => props.record.revision === null)
const can = computed(() => new Set(fresh.value ? course.value?.can : props.record.can))
const locked = computed(() => !can.value.has('content.write'))

const written = ref<{ done: number; of: number } | null>(null)
const part = useEditedPart<MaterialEdit, MaterialRecord>(() => editOf(props.record), {
  save(edit, _saved, signal) {
    written.value = null
    return materialsApi.save(props.record, edit, signal, (done, of) => { written.value = { done, of } })
  },
  part: editOf,
  current(refusal) {
    if (refusal.code !== 'management_conflict') return null
    const now = refusal.details.current as MaterialRecord
    keep(now)
    return editOf(now)
  },
  async onSaved(_edit, now) {
    keep(now)
    // The guard of unsaved edits learns that they are saved before the page moves to the material's own address.
    await nextTick()
    if (route.name === 'teach-material-new') await router.replace({ name: 'teach-material', params: { materialId: now.id } })
  },
})
const { draft, dirty, busy } = part
const titleValid = computed(() => !!draft.value.title.trim())
const urlValid = computed(() => isSourceUrl(draft.value.sourceUrl))
const valid = computed(() => titleValid.value && urlValid.value && draft.value.sections.every(({ text }) => text.trim()))
const saveLabel = computed(() => busy.value && written.value
  ? i18n.t('teachMaterialSaving', { done: i18n.n(written.value.done), of: i18n.n(written.value.of) }) : i18n.t('managerSaveDraft'))

const importing = ref(false)
/** Whether there is something to work on; until then a new material asks for its file alone. */
const begun = ref(!fresh.value)
const working = computed(() => begun.value && !importing.value)
watch(working, async now => {
  // What is hidden takes no focus, and the form shows only once this change is on the page.
  await nextTick()
  if (now) document.getElementById(`${id}-title`)?.focus()
})

/** Puts back what an import or a removal replaced in the draft. */
const undo = (before: Pick<MaterialEdit, 'file' | 'sections'>) => ({ action: { label: i18n.t('commonUndo'), onClick: () => { Object.assign(draft.value, before) } } })
function imported({ file, sections }: { file: MaterialFile; sections: MaterialSection[] }) {
  const before = { file: draft.value.file, sections: draft.value.sections }
  Object.assign(draft.value, { file, sections })
  if (!titleValid.value) draft.value.title = file.name.replace(/\.[^.]+$/, '').slice(0, materialLimits.title)
  begun.value = true
  toast.success(i18n.t('teachMaterialRead', { name: file.name, n: i18n.n(sections.length) }, sections.length), before.sections.length ? undo(before) : undefined)
}
function removeOriginal() {
  const before = { file: draft.value.file, sections: draft.value.sections }
  draft.value.file = null
  toast.success(i18n.t('teachMaterialOriginalRemoved'), undo(before))
}
function writeByHand() {
  draft.value.sections = [newSection()]
  begun.value = true
}

/** Where the original opens: once a saved draft names it. */
const original = computed(() => {
  const { id: materialId, revision, file } = props.record
  return file && revision !== null && file.id === draft.value.file?.id ? { href: materialFileUrl({ materialId, revision }), shown: browserView(materialViewOf(file.type)) } : null
})
/** The original at a section's page or moment, which a browser goes to by the address when it shows the format itself. */
function originalAt({ page, start }: MaterialSection) {
  const place = page !== undefined ? `page=${page}` : start !== undefined ? `t=${start / 1000}` : null
  return original.value?.shown && place ? `${original.value.href}#${place}` : undefined
}

const doing = useActs(props.read.retry)
const acts = computed(() => ({
  publish: {
    label: i18n.t('materialPublish'), effect: i18n.t('teachMaterialPublishEffect'), said: 'materialPublished',
    run: async (signal: AbortSignal) => keep(await materialsApi.publish(props.record, signal)),
  },
  withdraw: {
    label: i18n.t('materialWithdraw'), effect: i18n.t('materialWithdrawEffect'), said: 'materialWithdrawn',
    run: async (signal: AbortSignal) => keep(await materialsApi.withdraw(props.record, signal)),
  },
  remove: {
    label: i18n.t('teachMaterialDelete'), effect: i18n.t('teachMaterialDeleteEffect'), said: 'teachMaterialDeleted',
    async run(signal: AbortSignal) {
      await materialsApi.remove(props.record.id, signal)
      part.discard()
      await nextTick()
      await router.replace(materials.value)
      await kept.drop(materialsApi.one(props.record.id))
      void kept.renew()
    },
  },
} as const))

const steps = ['teachMaterialStepFile', 'teachMaterialStepCheck', 'learningPublish'] as const
/** The step a material not published yet is at. */
const step = computed(() => !working.value ? 0 : fresh.value || dirty.value ? 1 : 2)
const materials = computed(() => ({ name: 'teach-course', params: { courseId: props.record.collectionId, tab: 'materials' } }))
const trail = computed(() => [{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }, { to: materials.value, label: course.value?.title ?? i18n.t('placeCollection') }])
</script>

<template>
  <PageFrame width="reading" :trail="trail" :title="fresh ? i18n.t('teachNewMaterial') : record.title" :content="!fresh" :description="fresh ? i18n.t('teachMaterialIntro') : undefined">
    <template v-if="!fresh" #actions><RecordActions :record="record" :acts="acts" :doing="doing" :dirty="dirty || importing" ready /></template>
    <template v-if="!fresh" #below><RecordStanding :record="record" :doing="doing" :read="read" :dirty="dirty" /></template>

    <ReadState v-if="fresh && locked" :value="course" :message="courseMessage" :busy="courseBusy" @retry="readCourse"><WorkspaceNotice :text="i18n.t('workspaceActionDenied')" /></ReadState>
    <template v-else>
      <StepTrack v-if="!locked && record.publishedRevision === null" :steps="steps.map(key => i18n.t(key))" :at="step" :label="i18n.t('teachNewMaterial')" />
      <DiscardChangesGuard :dirty="importing && !dirty" />
      <div v-if="!locked || draft.file" class="grid gap-3">
        <OriginalFile v-model:importing="importing" :file="draft.file" :course-id="record.collectionId" :href="original?.href" :locked="locked" :disabled="busy" :first="!begun" @imported="imported" @removed="removeOriginal" />
        <Button v-if="!begun && !importing" type="button" variant="link" class="justify-self-center pointer-coarse:h-11" @click="writeByHand">{{ i18n.t('teachMaterialByHand') }}</Button>
      </div>
      <Transition enter-active-class="transition duration-200 ease-out-strong" enter-from-class="opacity-0 translate-y-2">
        <DraftForm v-show="working" v-slot="{ submitted }" :part="part" :valid="valid" :locked="locked" :fresh="fresh" :save-label="saveLabel">
          <fieldset class="grid min-w-0 gap-8" :disabled="busy">
            <PageSection :title="i18n.t('learningDetails')">
              <p v-if="!locked" class="text-sm text-muted-foreground">{{ i18n.t('materialDetailsHint') }}</p>
              <FieldGroup>
                <Field>
                  <FieldLabel :for="`${id}-title`">{{ i18n.t('materialTitle') }}</FieldLabel>
                  <Input :id="`${id}-title`" v-model="draft.title" class="pointer-coarse:h-11" dir="auto" :readonly="locked" :maxlength="materialLimits.title" :aria-invalid="submitted && !titleValid" />
                  <FieldError v-if="submitted && !titleValid">{{ i18n.t('contentFieldRequired') }}</FieldError>
                </Field>
                <div class="grid gap-x-4 gap-y-7 sm:grid-cols-2">
                  <Field>
                    <FieldLabel :for="`${id}-edition`">{{ i18n.t('materialEdition') }}</FieldLabel>
                    <Input :id="`${id}-edition`" v-model="draft.edition" class="pointer-coarse:h-11" dir="auto" :readonly="locked" :maxlength="materialLimits.edition" />
                  </Field>
                  <Field>
                    <FieldLabel :for="`${id}-url`">{{ i18n.t('materialUrl') }}</FieldLabel>
                    <Input :id="`${id}-url`" v-model="draft.sourceUrl" class="pointer-coarse:h-11" type="url" dir="ltr" placeholder="https://" :readonly="locked" :maxlength="materialLimits.url" :aria-invalid="submitted && !urlValid" />
                    <FieldError v-if="submitted && !urlValid">{{ i18n.t('materialUrlInvalid') }}</FieldError>
                    <a v-if="draft.sourceUrl.trim() && urlValid" :href="draft.sourceUrl.trim()" target="_blank" rel="noopener noreferrer" class="flex min-h-6 items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">{{ i18n.t('lectureOriginalSource') }}<ExternalLink class="size-3.5" aria-hidden="true" /></a>
                  </Field>
                </div>
              </FieldGroup>
            </PageSection>
            <SectionList v-model="draft.sections" :locked="locked" :submitted="submitted" :original-at="originalAt" />
            <LinkedSets v-model="draft.practiceSets" :course-id="record.collectionId" :locked="locked" />
          </fieldset>
        </DraftForm>
      </Transition>
    </template>
  </PageFrame>
</template>
