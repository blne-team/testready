<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, onMounted, ref, useId, useTemplateRef } from 'vue'
import { toast } from 'vue-sonner'
import equal from 'fast-deep-equal'
import { ExternalLink, Plus, Trash2 } from '@lucide/vue'
import { clockText, isSourceUrl, materialLimits, newId, type MaterialBank, type ManagedMaterial } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { importOriginal, materialFileUrl, materialProblemText, materialTextLength, originalAccept, originalMaxBytes, transcribesMedia, type MaterialFileProblem } from '@/app/materials'
import { useI18nStore } from '@/i18n/store'
import { fittedDraftSections } from '@/ui/outlineSections'
import { documentReading } from '@/ui/documentText'
import TextRecognitionOffer from '@/ui/TextRecognitionOffer.vue'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { ScrollArea } from '@/ui/components/scroll-area'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import FilePicker from '@/ui/FilePicker.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi, type MaterialForm } from './api'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import { draftStatus } from './draftStatus'
import { useCollectionItem } from './collectionItem'

/**
 * Edits a material: its citation details, the practice sets that may cite it, and its text in sections, of any length.
 * Importing a file reads its sections by its structure (pages, headings, slides, sheets, or a recording's transcript,
 * round by round), each in the format its importer writes, and stores it as the material's original, which document
 * viewers show on boards; a section written here is plain text unless its editor makes it Markdown. The draft that names
 * it is saved with the editor's save, its details and then its sections in batches.
 */
const props = defineProps<{ collectionId: string; materialId: string; banks: readonly MaterialBank[]; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ saved: [material: ManagedMaterial]; published: [material: ManagedMaterial] }>()
const i18n = useI18nStore()
const recognition = useTemplateRef('recognition')
const id = useId()
const { open, link } = useCollectionItem('materials')
const { busy, message, failure, run } = useRequestTask()
const problem = ref<MaterialFileProblem>()
/** While a recording is transcribed, the moment its transcript reaches, in milliseconds. */
const transcribed = ref<number>()
const saved = ref<MaterialForm>()
const { draft, dirty, reset, commit } = useDraft(saved)
const submitted = ref(false)
const conflict = computed(() => failure.value?.status === 409)
const sectionIndex = ref(0)
const confirming = ref<'section' | null>(null)
const section = computed(() => draft.value?.sections[sectionIndex.value])
const textLength = computed(() => draft.value ? materialTextLength(draft.value.sections) : 0)
const titleValid = computed(() => !!draft.value?.title.trim())
const urlValid = computed(() => !!draft.value && isSourceUrl(draft.value.sourceUrl))
const textValid = computed(() => !!draft.value?.sections.every(item => item.text.trim()))
const valid = computed(() => !!draft.value && titleValid.value && urlValid.value && textValid.value)
const publishable = computed(() => !!draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision && !dirty.value)
const transcription = computed(transcribesMedia)
/** The saved original, which opens from the saved draft's revision. */
const savedFile = computed(() => !dirty.value && draft.value?.file && draft.value.revision !== null ? draft.value.file : null)

/** Shows `material` as the server has it. */
function install(material: MaterialForm) {
  commit(material)
  sectionIndex.value = Math.min(sectionIndex.value, material.sections.length - 1)
  submitted.value = false
}

/** Drops the edits, an imported original among them. */
function discard() {
  reset()
  sectionIndex.value = Math.min(sectionIndex.value, (draft.value?.sections.length ?? 1) - 1)
  submitted.value = false
}

/** After a conflict: the material as it is saved now replaces the draft. */
function reload() {
  return run(load, 'materialUnavailable')
}

async function load(signal: AbortSignal, materialId = props.materialId) {
  const material = await managerApi.material(materialId, signal)
  if (!signal.aborted) install(material)
}

onMounted(() => {
  if (props.materialId !== 'new') return void run(load, 'materialUnavailable')
  install({
    id: newId(), collectionId: props.collectionId, title: '', edition: '',
    sourceUrl: '', practiceSetIds: [], file: null, sections: [{ id: newId(), locator: '', text: '', format: 'plain' }], revision: null, publishedRevision: null,
  })
})

function save() {
  const material = draft.value
  submitted.value = true
  if (!material || !valid.value || !props.canWrite || !dirty.value) return
  return run(async signal => {
    // Sections are sent again only when they changed, or when the title or edition did, which their search terms hold.
    const before = saved.value
    const keepSections = material.revision !== null && !!before && equal(material.sections, before.sections)
      && material.title.trim() === before.title.trim() && material.edition.trim() === before.edition.trim()
    const sections = keepSections ? material.sections : fittedDraftSections(material.sections)
    const { material: summary } = await managerApi.saveMaterial({ ...material, sections }, keepSections, signal)
    if (signal.aborted) return
    sectionIndex.value = sections.findIndex(item => item.id === section.value?.id)
    install({ ...material, sections, revision: summary.revision, publishedRevision: summary.publishedRevision })
    emit('saved', summary)
    const { id } = summary
    toast.success(i18n.t('materialSaved'))
    if (props.materialId === 'new') await open(id, { replace: true })
  }, 'commonSaveError')
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const material = draft.value
  if (!material || material.revision === null || !props.canPublish || (action === 'publish' && dirty.value)) return
  const { revision } = material
  return run(async signal => {
    const { material: summary } = await managerApi.materialStatus(material.id, revision, action, signal)
    if (signal.aborted) return
    // Only the publication changed on the server; unsaved edits stay.
    material.publishedRevision = summary.publishedRevision
    if (saved.value) saved.value = { ...saved.value, publishedRevision: summary.publishedRevision }
    done?.()
    emit('published', summary)
    toast.success(i18n.t(action === 'publish' ? 'materialPublished' : 'materialWithdrawn'))
  }, 'commonSaveError')
}

function toggleBank(slug: string, checked: boolean | 'indeterminate') {
  if (!draft.value) return
  draft.value.practiceSetIds = checked === true ? [...draft.value.practiceSetIds, slug] : draft.value.practiceSetIds.filter(item => item !== slug)
}

function addSection() {
  if (!draft.value) return
  draft.value.sections.push({ id: newId(), locator: '', text: '', format: 'plain' })
  sectionIndex.value = draft.value.sections.length - 1
}

function removeSection(done: () => void) {
  if (!draft.value || draft.value.sections.length <= 1) return
  draft.value.sections.splice(sectionIndex.value, 1)
  sectionIndex.value = Math.min(sectionIndex.value, draft.value.sections.length - 1)
  done()
}

/**
 * Stores `file` as the material's original and puts the sections read from it in place of the draft's: the material is
 * its original's text. The draft names the original once it is saved.
 */
function importFile(file: File) {
  const material = draft.value
  if (!material || !props.canWrite) return
  problem.value = undefined
  transcribed.value = undefined
  return run(async signal => {
    const result = await importOriginal(file, newId(), managerApi.materialFiles(material.collectionId), documentReading(i18n, pages => recognition.value!.offer(pages)), signal, async sections => {
      const last = sections.at(-1)
      if (last?.start !== undefined) transcribed.value = last.start
    })
    transcribed.value = undefined
    if (signal.aborted) return
    if ('problem' in result) {
      problem.value = result.problem
      return
    }
    material.file = result.file
    material.sections = result.sections
    sectionIndex.value = 0
    if (!material.title.trim()) material.title = file.name.replace(/\.[^.]+$/, '')
  }, 'materialFileUploadError')
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <BackLink :to="link()" :label="i18n.t('materialLibrary')" />
    <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-else-if="!draft" />
    <form v-else class="grid min-w-0 gap-4" novalidate @submit.prevent="save">
      <DiscardChangesGuard :dirty="canWrite && dirty" />
      <fieldset class="grid min-w-0 gap-4" :disabled="busy">
        <Card>
          <CardHeader>
            <CardTitle class="text-lg wrap-break-word">{{ draft.title.trim() || i18n.t('materialNew') }}</CardTitle>
            <CardDescription>{{ i18n.t('materialDetailsHint') }}</CardDescription>
            <CardAction><PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" /></CardAction>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel :for="id + '-title'">{{ i18n.t('materialTitle') }}</FieldLabel>
                <Input :id="id + '-title'" v-model="draft.title" :readonly="!canWrite" :maxlength="materialLimits.title"
                  :aria-invalid="submitted && !titleValid" />
                <FieldError v-if="submitted && !titleValid">{{ i18n.t('contentFieldRequired') }}</FieldError>
              </Field>
              <div class="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel :for="id + '-edition'">{{ i18n.t('materialEdition') }}</FieldLabel>
                  <Input :id="id + '-edition'" v-model="draft.edition" :readonly="!canWrite" :maxlength="materialLimits.edition" />
                </Field>
                <Field>
                  <FieldLabel :for="id + '-url'">{{ i18n.t('materialUrl') }}</FieldLabel>
                  <Input :id="id + '-url'" v-model="draft.sourceUrl" :readonly="!canWrite" type="url" placeholder="https://" :maxlength="materialLimits.url"
                    :aria-invalid="submitted && !urlValid" />
                  <FieldError v-if="submitted && !urlValid">{{ i18n.t('materialUrlInvalid') }}</FieldError>
                </Field>
              </div>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle class="text-base">{{ i18n.t('materialLinkedBanks') }}</CardTitle>
            <CardDescription>{{ i18n.t(banks.length ? 'materialBankHelp' : 'materialNoBanks') }}</CardDescription>
          </CardHeader>
          <CardContent v-if="banks.length">
            <ScrollArea class="max-h-60 rounded-md border">
              <div class="grid gap-3 p-3">
                <Field v-for="bank in banks" :key="bank.slug" orientation="horizontal">
                  <Checkbox :id="`${id}-bank-${bank.slug}`" :model-value="draft.practiceSetIds.includes(bank.slug)"
                    :disabled="!canWrite"
                    @update:model-value="checked => toggleBank(bank.slug, checked)" />
                  <FieldLabel :for="`${id}-bank-${bank.slug}`" class="min-w-0 font-normal wrap-break-word">
                    <span><bdi>{{ bank.title }}</bdi><span v-if="bank.collectionTitle !== bank.title" class="text-muted-foreground"> · <bdi>{{ bank.collectionTitle }}</bdi></span></span>
                  </FieldLabel>
                </Field>
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle class="text-base">{{ i18n.t('materialContent') }}</CardTitle>
            <CardDescription>{{ i18n.t('materialContentHint') }}</CardDescription>
            <CardAction class="text-sm text-muted-foreground tabular-nums">{{ i18n.n(textLength) }}</CardAction>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field v-if="canWrite">
                <FilePicker :accept="originalAccept()" :label="i18n.t('materialImport')" :disabled="busy" class="justify-self-start"
                  :aria-describedby="id + '-import-hint'" @select="importFile" />
                <FieldDescription :id="id + '-import-hint'">
                  {{ i18n.t('workspaceUploadFormats') }}
                  {{ transcription ? i18n.t('materialMediaFormats') : '' }}
                  {{ i18n.t('fileLargerThan', { size: i18n.formatFileSize(originalMaxBytes()) }) }}
                  {{ draft.file ? i18n.t('materialFileReplaceHint') : '' }}
                </FieldDescription>
              </Field>
              <div v-if="draft.file" class="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
                <span class="me-auto min-w-0 text-sm text-muted-foreground wrap-anywhere" dir="auto">
                  {{ i18n.t('materialFileDetails', { name: draft.file.name, size: i18n.formatFileSize(draft.file.bytes) }) }}
                </span>
                <Button v-if="savedFile" as-child variant="outline" size="sm">
                  <a :href="materialFileUrl({ materialId: draft.id, revision: draft.revision! })" target="_blank" rel="noopener">
                    {{ i18n.t('materialFileOpen') }}<ExternalLink aria-hidden="true" />
                  </a>
                </Button>
                <Button v-if="canWrite" variant="ghost" size="sm" type="button" @click="draft.file = null">
                  <Trash2 aria-hidden="true" />{{ i18n.t('materialFileRemove') }}
                </Button>
              </div>
              <p v-if="transcribed !== undefined" class="text-sm text-muted-foreground" role="status">{{ i18n.t('materialTranscribing', { time: clockText(transcribed) }) }}</p>
              <WorkspaceNotice v-if="problem" tone="error" :text="materialProblemText(i18n, problem)" />
              <div class="flex flex-wrap items-end gap-2">
                <Field class="min-w-48 flex-1">
                  <FieldLabel :for="id + '-section'">{{ i18n.t('materialSection') }}</FieldLabel>
                  <NativeSelect :id="id + '-section'" v-model="sectionIndex" :disabled="busy">
                    <NativeSelectOption v-for="(entry, index) in draft.sections" :key="entry.id" :value="index">
                      {{ entry.locator || i18n.t('materialSectionNumber', { n: index + 1 }) }}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <template v-if="canWrite">
                  <Button variant="outline" type="button" @click="addSection">
                    <Plus aria-hidden="true" />{{ i18n.t('materialAddSection') }}
                  </Button>
                  <ConfirmAction v-if="draft.sections.length > 1" :open="confirming === 'section'" :title="i18n.t('materialRemoveSection')"
                    :target="section?.locator || i18n.t('materialSectionNumber', { n: sectionIndex + 1 })" :description="i18n.t('materialRemoveSectionEffect')"
                    :confirm-label="i18n.t('materialRemoveSection')" destructive @update:open="value => confirming = value ? 'section' : null"
                    @confirm="removeSection">
                    <Button variant="ghost" type="button"><Trash2 aria-hidden="true" />{{ i18n.t('materialRemoveSection') }}</Button>
                  </ConfirmAction>
                </template>
              </div>
              <template v-if="section">
                <Field>
                  <FieldLabel :for="id + '-locator'">{{ i18n.t('materialLocator') }}</FieldLabel>
                  <Input :id="id + '-locator'" v-model="section.locator" :readonly="!canWrite" :maxlength="materialLimits.locator" />
                </Field>
                <Field>
                  <FieldLabel :for="id + '-format'">{{ i18n.t('materialTextFormat') }}</FieldLabel>
                  <NativeSelect :id="id + '-format'" v-model="section.format" :disabled="!canWrite">
                    <NativeSelectOption value="plain">{{ i18n.t('materialTextPlain') }}</NativeSelectOption>
                    <NativeSelectOption value="markdown">{{ i18n.t('materialTextMarkdown') }}</NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel :for="id + '-text'">{{ i18n.t('materialText') }}</FieldLabel>
                  <Textarea :id="id + '-text'" v-model="section.text" :readonly="!canWrite" rows="12" class="max-h-[60svh]"
                    :aria-invalid="submitted && !section.text.trim()" />
                  <FieldError v-if="submitted && !textValid">{{ i18n.t('contentFieldRequired') }}</FieldError>
                </Field>
              </template>
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button v-if="conflict" variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonReload') }}</Button>
      </WorkspaceNotice>
      <div v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10 md:shadow-sm">
        <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="busy || !dirty"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}</Button>
        <Button v-if="canWrite && dirty" variant="ghost" type="button" :disabled="busy" @click="discard">{{ i18n.t('commonDiscardChanges') }}</Button>
        <PublicationActions :revision="draft.revision" :published-revision="draft.publishedRevision"
          :can-publish="canPublish" :busy="busy" :publish-disabled="!publishable" publish-label="materialPublish" hide-badge
          :withdrawal="{ label: 'materialWithdraw', description: 'materialWithdrawEffect', target: draft.title, destructive: true }"
          :error="message && i18n.t(message)" @status="setStatus" />
        <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(draftStatus(draft.revision, dirty)) }}</span>
      </div>
    </form>
    <TextRecognitionOffer ref="recognition" />
  </div>
</template>
