<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { ArrowLeft, Plus, Trash2 } from '@lucide/vue'
import { studyMaterialLimits, supportedLocales, type StudyMaterialBank, type StudyMaterialSection } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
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
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager, type StudyMaterialForm } from './api'
import ConfirmAction from './ConfirmAction.vue'
import PublicationBadge from './PublicationBadge.vue'
import { useDiscardGuard } from './useDiscardGuard'
import { useManagerRoute } from './useManagerRoute'

/**
 * Edits a study material: its citation details, the practice sets that may cite it, and its text in sections (pages or
 * chapters). Imported documents are read in the browser; only their text is saved.
 */
const props = defineProps<{ collectionId: string; materialId: string; banks: readonly StudyMaterialBank[]; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; saved: [id: string]; published: [] }>()
const i18n = useI18nStore()
const id = useId()
const { open } = useManagerRoute()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const draft = ref<StudyMaterialForm>()
const saved = ref('')
const sectionIndex = ref(0)
const confirming = ref<'withdraw' | 'section' | null>(null)
const section = computed(() => draft.value?.sections[sectionIndex.value])
const textLength = computed(() => draft.value?.sections.reduce((sum, item) => sum + item.text.trim().length, 0) ?? 0)
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value)
const valid = computed(() => !!draft.value && !!draft.value.title.trim() && draft.value.sections.every(item => item.text.trim()) &&
  textLength.value <= studyMaterialLimits.text && draft.value.bankSlugs.length <= studyMaterialLimits.banks)
const publishable = computed(() => !!draft.value && draft.value.revision !== null && draft.value.revision !== draft.value.publishedRevision && !dirty.value)

useDiscardGuard(() => props.canWrite && dirty.value)

async function load(signal: AbortSignal, materialId = props.materialId) {
  const { material } = await manager(signal).material(materialId)
  if (signal.aborted) return
  draft.value = material
  sectionIndex.value = Math.min(sectionIndex.value, material.sections.length - 1)
  saved.value = JSON.stringify(material)
}

onMounted(() => {
  if (props.materialId !== 'new') return void run(load, undefined, 'materialUnavailable')
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, title: '', edition: '', locale: i18n.locale,
    sourceUrl: '', bankSlugs: [], sections: [{ id: crypto.randomUUID(), locator: '', text: '' }], revision: null, publishedRevision: null,
  }
  saved.value = JSON.stringify(draft.value)
})

function save() {
  const material = draft.value
  if (!material || !valid.value || !props.canWrite) return
  return run(async signal => {
    await manager(signal).saveMaterial(material)
    await load(signal, material.id)
    if (signal.aborted) return
    emit('saved', material.id)
    toast.success(i18n.t('materialSaved'))
    if (props.materialId === 'new') await open({ material: material.id }, { replace: true })
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const material = draft.value
  if (!material || material.revision === null || !props.canPublish || (action === 'publish' && dirty.value)) return
  const { revision } = material
  return run(async signal => {
    await manager(signal).materialStatus(material.id, revision, action)
    if (action === 'withdraw' && dirty.value) {
      // Keep unsaved edits; only the publication state changed on the server.
      material.publishedRevision = null
      saved.value = JSON.stringify({ ...JSON.parse(saved.value), publishedRevision: null })
    } else {
      await load(signal, material.id)
    }
    if (signal.aborted) return
    done?.()
    emit('published')
    toast.success(i18n.t(action === 'publish' ? 'materialPublished' : 'materialWithdrawn'))
  })
}

function toggleBank(slug: string, checked: boolean | 'indeterminate') {
  if (!draft.value) return
  draft.value.bankSlugs = checked === true ? [...draft.value.bankSlugs, slug] : draft.value.bankSlugs.filter(item => item !== slug)
}

function addSection() {
  if (!draft.value || draft.value.sections.length >= studyMaterialLimits.sections) return
  draft.value.sections.push({ id: crypto.randomUUID(), locator: '', text: '' })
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
  if (file.size > studyMaterialLimits.importBytes) {
    message.value = 'workspaceFileLarge'
    return
  }
  return run(async signal => {
    let imported: StudyMaterialSection[]
    if (/\.pdf$/i.test(file.name)) {
      const { extractPdfPages } = await import('@/ui/pdfText')
      imported = (await extractPdfPages(file, signal)).map(page => ({ id: crypto.randomUUID(), locator: i18n.t('materialPage', { n: page.number }), text: page.text }))
    } else {
      const { parseBrowserFile } = await import('@/ui/documentText')
      imported = [{ id: crypto.randomUUID(), locator: '', text: (await parseBrowserFile(file)).trim() }]
    }
    if (signal.aborted) return
    imported = imported.filter(item => item.text)
    if (!imported.length) throw new Error('The document has no readable text')
    const sections = [...material.sections.filter(item => item.text.trim()), ...imported]
    if (sections.length > studyMaterialLimits.sections || sections.reduce((sum, item) => sum + item.text.trim().length, 0) > studyMaterialLimits.text) {
      message.value = 'materialTooLong'
      return
    }
    material.sections = sections
    sectionIndex.value = sections.length - imported.length
    if (!material.title.trim()) material.title = file.name.replace(/\.[^.]+$/, '').slice(0, studyMaterialLimits.title)
  }, undefined, 'workspaceFileUnreadable')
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
                  <FieldLabel :for="id + '-locale'">{{ i18n.t('materialLanguage') }}</FieldLabel>
                  <NativeSelect :id="id + '-locale'" v-model="draft.locale" :disabled="!canWrite">
                    <NativeSelectOption v-for="locale in supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</NativeSelectOption>
                  </NativeSelect>
                </Field>
              </div>
              <Field>
                <FieldLabel :for="id + '-url'">{{ i18n.t('materialUrl') }}</FieldLabel>
                <Input :id="id + '-url'" v-model="draft.sourceUrl" :readonly="!canWrite" type="url" pattern="https://.+" placeholder="https://" :maxlength="studyMaterialLimits.url" />
              </Field>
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
                <Input :id="id + '-import'" type="file" accept=".pdf,.txt,.md,.html,.htm,.docx,.xlsx,.xls,.csv,.pptx,.epub,.odt,.ods"
                  :aria-describedby="id + '-import-hint'" @change="importFile" />
                <FieldDescription :id="id + '-import-hint'">{{ i18n.t('workspaceUploadFormats') }}</FieldDescription>
              </Field>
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
                  <FieldDescription v-if="textLength > studyMaterialLimits.text">{{ i18n.t('materialTooLong') }}</FieldDescription>
                </Field>
              </template>
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      <div v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 md:sticky md:bottom-4 md:z-10 md:shadow-sm">
        <Button v-if="canWrite" type="submit" :disabled="busy || !valid || !dirty"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}</Button>
        <Button v-if="canPublish && draft.revision !== null && draft.revision !== draft.publishedRevision" variant="outline" type="button"
          :disabled="busy || !publishable" @click="setStatus('publish')">{{ i18n.t('materialPublish') }}</Button>
        <ConfirmAction v-if="canPublish && draft.publishedRevision !== null" :open="confirming === 'withdraw'" :title="i18n.t('materialWithdraw')"
          :target="draft.title" :description="i18n.t('materialWithdrawEffect')" :confirm-label="i18n.t('materialWithdraw')" destructive :busy="busy"
          :error="message && i18n.t(message)" @update:open="value => confirming = value ? 'withdraw' : null" @confirm="done => setStatus('withdraw', done)">
          <Button variant="ghost" type="button" :disabled="busy">{{ i18n.t('materialWithdraw') }}</Button>
        </ConfirmAction>
        <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(dirty ? 'contentUnsavedChanges' : 'contentAllSaved') }}</span>
      </div>
    </form>
  </div>
</template>
