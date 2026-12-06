<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { ArrowLeft, ExternalLink, Plus, Trash2 } from '@lucide/vue'
import { documentReadBytes, materialDocumentLimits, newId, studyMaterialLimits, type StudyMaterialBank, type StudyMaterialDraft, type StudyMaterialSection, type StudyMaterialSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { ScrollArea } from '@/ui/components/scroll-area'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import { documentAccept, importSections } from '@/ui/documentText'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { draftMaterialDocument, manager, type StudyMaterialForm } from './api'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import { draftStatus } from './draftStatus'
import { useManagerRoute } from './useManagerRoute'

/**
 * Edits a study material: its citation details, the practice sets that may cite it, and its text in sections (pages or
 * chapters). PDF imports can also keep the original document so it can play on a canvas.
 */
const props = defineProps<{ collectionId: string; materialId: string; banks: readonly StudyMaterialBank[]; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ saved: [material: StudyMaterialSummary]; published: [material: StudyMaterialSummary] }>()
const i18n = useI18nStore()
const id = useId()
const { open } = useManagerRoute()
const { busy, message, run } = useRequestTask()
const draft = ref<StudyMaterialForm>()
const pendingPdf = ref<{ file: File; pages: number }>()
const saved = ref('')
const sectionIndex = ref(0)
const confirming = ref<'section' | null>(null)
const section = computed(() => draft.value?.sections[sectionIndex.value])
const textLength = computed(() => draft.value?.sections.reduce((sum, item) => sum + item.text.trim().length, 0) ?? 0)
const textDirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value)
const dirty = computed(() => textDirty.value || !!pendingPdf.value)
const valid = computed(() => !!draft.value && !!draft.value.title.trim() && draft.value.sections.every(item => item.text.trim()) &&
  textLength.value <= studyMaterialLimits.text && draft.value.bankSlugs.length <= studyMaterialLimits.banks)
const publishable = computed(() => !!draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision && !dirty.value)


/** Shows `material` as the server has it. */
function install(material: StudyMaterialDraft) {
  draft.value = material
  sectionIndex.value = Math.min(sectionIndex.value, material.sections.length - 1)
  saved.value = JSON.stringify(material)
}

async function load(signal: AbortSignal, materialId = props.materialId) {
  const { material } = await manager(signal).material(materialId)
  if (!signal.aborted) install(material)
}

onMounted(() => {
  if (props.materialId !== 'new') return void run(load, 'materialUnavailable')
  draft.value = {
    id: newId(), collectionId: props.collectionId, title: '', edition: '',
    sourceUrl: '', bankSlugs: [], document: null, sections: [{ id: newId(), locator: '', text: '' }], revision: null, publishedRevision: null,
  }
  saved.value = JSON.stringify(draft.value)
})

function save() {
  const material = draft.value
  if (!material || !valid.value || !props.canWrite || !dirty.value) return
  const uploading = !!pendingPdf.value
  return run(async signal => {
    const api = manager(signal)
    if (textDirty.value) {
      const { material: stored } = await api.saveMaterial(material)
      if (signal.aborted) return
      install(stored)
    }
    const current = draft.value
    if (signal.aborted || !current || current.revision === null) return
    let summary: StudyMaterialSummary = { ...current, revision: current.revision }
    const original = pendingPdf.value
    if (original) {
      const { material } = await api.uploadMaterialDocument(current.id, current.revision, original.pages, original.file)
      if (signal.aborted) return
      draft.value = { ...current, ...material }
      saved.value = JSON.stringify(draft.value)
      pendingPdf.value = undefined
      summary = material
    }
    const { id, collectionId, title, revision, publishedRevision } = summary
    emit('saved', { id, collectionId, title, revision, publishedRevision })
    toast.success(i18n.t('materialSaved'))
    if (props.materialId === 'new') await open({ material: current.id }, { replace: true })
  }, uploading ? 'materialDocumentUploadError' : 'managerUpdateError')
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const material = draft.value
  if (!material || material.revision === null || !props.canPublish || (action === 'publish' && dirty.value)) return
  const { revision } = material
  return run(async signal => {
    const { material: summary } = await manager(signal).materialStatus(material.id, revision, action)
    if (signal.aborted) return
    // Only the publication changed on the server; unsaved edits stay.
    material.publishedRevision = summary.publishedRevision
    saved.value = JSON.stringify({ ...JSON.parse(saved.value), publishedRevision: summary.publishedRevision })
    done?.()
    emit('published', summary)
    toast.success(i18n.t(action === 'publish' ? 'materialPublished' : 'materialWithdrawn'))
  }, 'managerUpdateError')
}

function toggleBank(slug: string, checked: boolean | 'indeterminate') {
  if (!draft.value) return
  draft.value.bankSlugs = checked === true ? [...draft.value.bankSlugs, slug] : draft.value.bankSlugs.filter(item => item !== slug)
}

function addSection() {
  if (!draft.value || draft.value.sections.length >= studyMaterialLimits.sections) return
  draft.value.sections.push({ id: newId(), locator: '', text: '' })
  sectionIndex.value = draft.value.sections.length - 1
}

function removeSection(done: () => void) {
  if (!draft.value || draft.value.sections.length <= 1) return
  draft.value.sections.splice(sectionIndex.value, 1)
  sectionIndex.value = Math.min(sectionIndex.value, draft.value.sections.length - 1)
  done()
}

function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const material = draft.value
  if (!file || !material || !props.canWrite) return
  return run(async signal => {
    const result = await importSections(file, signal, n => i18n.t('materialPage', { n }), true)
    if (signal.aborted) return
    if (result.error) {
      message.value = result.error
      return
    }
    const { pageCount } = result
    const pdf = pageCount !== null && pageCount <= materialDocumentLimits.pages ? { file, pages: pageCount } : undefined
    const imported: StudyMaterialSection[] = result.sections.map(section => ({ ...section, id: newId() }))
    if (!imported.length && !pdf) {
      message.value = 'workspaceFileUnreadable'
      return
    }
    const prior = imported.length ? material.sections.filter(item => item.text.trim()) : material.sections
    const withoutPage = ({ page: _page, ...item }: StudyMaterialSection) => item
    const sections = [...(pdf ? prior.map(withoutPage) : prior), ...(pageCount !== null && !pdf ? imported.map(withoutPage) : imported)]
    if (sections.length > studyMaterialLimits.sections || sections.reduce((sum, item) => sum + item.text.trim().length, 0) > studyMaterialLimits.text) {
      message.value = 'materialTooLong'
      return
    }
    if (pageCount !== null) {
      if (pdf) pendingPdf.value = pdf
      if (!pdf) message.value = 'materialDocumentLimit'
      else if (!imported.length) message.value = 'materialDocumentNoText'
    }
    material.sections = sections
    if (imported.length) sectionIndex.value = sections.length - imported.length
    if (!material.title.trim()) material.title = file.name.replace(/\.[^.]+$/, '').slice(0, studyMaterialLimits.title)
  }, 'workspaceFileUnreadable')
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <Button variant="ghost" size="sm" type="button" class="-ms-2 justify-self-start" @click="open({ material: undefined })">
      <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('materialLibrary') }}
    </Button>
    <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)" />
    <div v-else-if="!draft" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
      <Skeleton class="h-48 w-full" />
      <Skeleton class="h-72 w-full" />
    </div>
    <form v-else class="grid min-w-0 gap-4" @submit.prevent="save">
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
                <Input :id="id + '-title'" v-model="draft.title" required :readonly="!canWrite" :maxlength="studyMaterialLimits.title" />
              </Field>
              <div class="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel :for="id + '-edition'">{{ i18n.t('materialEdition') }}</FieldLabel>
                  <Input :id="id + '-edition'" v-model="draft.edition" :readonly="!canWrite" :maxlength="studyMaterialLimits.edition" />
                </Field>
                <Field>
                  <FieldLabel :for="id + '-url'">{{ i18n.t('materialUrl') }}</FieldLabel>
                  <Input :id="id + '-url'" v-model="draft.sourceUrl" :readonly="!canWrite" type="url" pattern="https://.+" placeholder="https://" :maxlength="studyMaterialLimits.url" />
                </Field>
              </div>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle class="text-base">{{ i18n.t('materialLinkedBanks') }}</CardTitle>
            <CardDescription>{{ i18n.t(banks.length ? 'materialBankHelp' : 'materialNoBanks') }}</CardDescription>
            <CardAction v-if="banks.length" class="text-sm text-muted-foreground tabular-nums">
              {{ i18n.t('contentCount', { used: draft.bankSlugs.length, limit: studyMaterialLimits.banks }) }}
            </CardAction>
          </CardHeader>
          <CardContent v-if="banks.length">
            <ScrollArea class="max-h-60 rounded-md border">
              <div class="grid gap-3 p-3">
                <Field v-for="bank in banks" :key="bank.slug" orientation="horizontal">
                  <Checkbox :id="`${id}-bank-${bank.slug}`" :model-value="draft.bankSlugs.includes(bank.slug)"
                    :disabled="!canWrite || (draft.bankSlugs.length >= studyMaterialLimits.banks && !draft.bankSlugs.includes(bank.slug))"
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
            <CardAction class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('contentCount', { used: textLength, limit: studyMaterialLimits.text }) }}</CardAction>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field v-if="canWrite">
                <FieldLabel :for="id + '-import'">{{ i18n.t('materialImport') }}</FieldLabel>
                <Input :id="id + '-import'" type="file" :accept="documentAccept"
                  :aria-describedby="id + '-import-hint'" @change="importFile" />
                <FieldDescription :id="id + '-import-hint'">{{ i18n.t('workspaceUploadFormats') }} {{ draft.document ? i18n.t('materialDocumentReplaceHint') : '' }}</FieldDescription>
              </Field>
              <div v-if="draft.document" class="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
                <span class="me-auto text-sm text-muted-foreground">
                  {{ i18n.t('materialDocumentDetails', { pages: draft.document.pages, size: i18n.formatFileSize(draft.document.bytes) }) }}
                </span>
                <Button as-child variant="outline" size="sm">
                  <a :href="draftMaterialDocument(draft.id)" target="_blank" rel="noopener">
                    {{ i18n.t('materialDocumentPreview') }}<ExternalLink aria-hidden="true" />
                  </a>
                </Button>
                <Button v-if="canWrite && !pendingPdf" variant="ghost" size="sm" type="button" @click="draft.document = null">
                  <Trash2 aria-hidden="true" />{{ i18n.t('materialDocumentRemove') }}
                </Button>
              </div>
              <div v-if="pendingPdf" class="rounded-md border px-3 py-2 text-sm">
                <p class="font-medium wrap-anywhere" dir="auto">{{ pendingPdf.file.name }}</p>
                <p class="text-muted-foreground">{{ i18n.t('materialDocumentPending') }}</p>
              </div>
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
                  <Button variant="outline" type="button" :disabled="draft.sections.length >= studyMaterialLimits.sections" @click="addSection">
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
                  <Input :id="id + '-locator'" v-model="section.locator" :readonly="!canWrite" :maxlength="studyMaterialLimits.locator" />
                </Field>
                <Field :data-invalid="textLength > studyMaterialLimits.text || undefined">
                  <FieldLabel :for="id + '-text'">{{ i18n.t('materialText') }}</FieldLabel>
                  <Textarea :id="id + '-text'" v-model="section.text" :readonly="!canWrite" rows="12" class="max-h-[60svh]" :maxlength="studyMaterialLimits.text"
                    :aria-invalid="textLength > studyMaterialLimits.text" />
                  <FieldDescription v-if="textLength > studyMaterialLimits.text">{{ i18n.t('materialTooLong', { characters: i18n.formatNumber(studyMaterialLimits.text), sections: i18n.formatNumber(studyMaterialLimits.sections) }) }}</FieldDescription>
                </Field>
              </template>
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message, { size: i18n.formatFileSize(message === 'workspaceFileLarge' ? documentReadBytes : materialDocumentLimits.bytes),
        pages: materialDocumentLimits.pages, characters: i18n.formatNumber(studyMaterialLimits.text), sections: i18n.formatNumber(studyMaterialLimits.sections) })" />
      <div v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10 md:shadow-sm">
        <Button v-if="canWrite" type="submit" :variant="dirty ? 'default' : 'outline'" :disabled="busy || !valid || !dirty"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}</Button>
        <PublicationActions :revision="draft.revision" :published-revision="draft.publishedRevision"
          :can-publish="canPublish" :busy="busy" :publish-disabled="!publishable" publish-label="materialPublish" hide-badge
          :withdrawal="{ label: 'materialWithdraw', description: 'materialWithdrawEffect', target: draft.title, destructive: true }"
          :error="message && i18n.t(message)" @status="setStatus" />
        <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(draftStatus(draft.revision, dirty)) }}</span>
      </div>
    </form>
  </div>
</template>
