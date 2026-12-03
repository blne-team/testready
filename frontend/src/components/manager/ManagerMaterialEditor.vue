<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { studyMaterialLimits, type StudyMaterialBank, type StudyMaterialSection, type StudyMaterialSummary } from '@exameow/shared'
import { manager, type StudyMaterialForm } from '@/api/manager'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'

const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; changed: []; 'has-published': [value: boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const materials = ref<StudyMaterialSummary[]>([])
const banks = ref<StudyMaterialBank[]>([])
const draft = ref<StudyMaterialForm>()
const saved = ref('')
const sectionIndex = ref(0)
const section = computed(() => draft.value?.sections[sectionIndex.value])
const textLength = computed(() => draft.value?.sections.reduce((sum, item) => sum + item.text.trim().length, 0) ?? 0)
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value)
const valid = computed(() => draft.value && draft.value.title.trim() && draft.value.sections.every(item => item.text.trim()) &&
  textLength.value <= studyMaterialLimits.text && draft.value.bankSlugs.length <= studyMaterialLimits.banks)

function newMaterial() {
  message.value = null
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, title: '', edition: '', locale: i18n.locale,
    sourceUrl: '', bankSlugs: [], sections: [{ id: crypto.randomUUID(), locator: '', text: '' }], revision: null, publishedRevision: null,
  }
  sectionIndex.value = 0
  saved.value = ''
}

async function load(signal: AbortSignal) {
  const result = await manager(signal).materials(props.collectionId)
  if (signal.aborted) return
  materials.value = result.materials
  banks.value = result.banks
  emit('has-published', result.materials.some(material => material.publishedRevision !== null))
}
onMounted(() => void run(load))

async function open(id: string, signal: AbortSignal, keepSection = false) {
  const { material } = await manager(signal).material(id)
  if (signal.aborted) return
  draft.value = material
  sectionIndex.value = keepSection ? Math.min(sectionIndex.value, material.sections.length - 1) : 0
  saved.value = JSON.stringify(material)
}

function save() {
  const material = draft.value
  if (!material || !valid.value || !props.canWrite) return
  void run(async signal => {
    await manager(signal).saveMaterial(material)
    await Promise.all([open(material.id, signal, true), load(signal)])
  }, 'managerSaved')
}

function status(action: 'publish' | 'withdraw') {
  const material = draft.value
  if (!material || material.revision === null || !props.canPublish || action === 'publish' && dirty.value) return
  const { id, revision } = material
  void run(async signal => {
    await manager(signal).materialStatus(id, revision, action)
    if (action === 'withdraw' && dirty.value) {
      material.publishedRevision = null
      saved.value = JSON.stringify({ ...JSON.parse(saved.value), publishedRevision: null })
      await load(signal)
    } else {
      await Promise.all([open(id, signal, true), load(signal)])
    }
    if (!signal.aborted) emit('changed')
  }, action === 'publish' ? 'materialPublished' : 'materialWithdrawn')
}

function addSection() {
  if (!draft.value || draft.value.sections.length >= studyMaterialLimits.sections) return
  draft.value.sections.push({ id: crypto.randomUUID(), locator: '', text: '' })
  sectionIndex.value = draft.value.sections.length - 1
}

function removeSection() {
  if (!draft.value || draft.value.sections.length <= 1) return
  draft.value.sections.splice(sectionIndex.value, 1)
  sectionIndex.value = Math.min(sectionIndex.value, draft.value.sections.length - 1)
}

function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const material = draft.value
  if (!file || !material || !props.canWrite) return
  if (file.size > 8 * 1024 * 1024) {
    message.value = 'workspaceFileLarge'
    return
  }
  void run(async signal => {
    let imported: StudyMaterialSection[]
    if (/\.pdf$/i.test(file.name)) {
      const { extractPdfPages } = await import('@/utils/pdfText')
      imported = (await extractPdfPages(file, signal)).map(page => ({ id: crypto.randomUUID(), locator: i18n.t('materialPage', { n: page.number }), text: page.text }))
    } else {
      const { parseBrowserFile } = await import('@/utils/documentText')
      imported = [{ id: crypto.randomUUID(), locator: '', text: (await parseBrowserFile(file)).trim() }]
    }
    if (signal.aborted) return
    imported = imported.filter(item => item.text)
    if (!imported.length) throw new Error('Empty reference document')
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
  <section class="workspace-panel workspace-stack">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="workspace-panel-title">{{ i18n.t('materialLibrary') }}</h2>
      <button v-if="canWrite" type="button" class="btn-outlined" :disabled="busy" @click="newMaterial">{{ i18n.t('materialNew') }}</button>
    </div>
    <ul v-if="materials.length" class="workspace-result-list">
      <li v-for="material in materials" :key="material.id">
        <button type="button" class="flex w-full items-baseline justify-between gap-3 break-words rounded-md px-3 py-2 text-start"
          :class="material.id === draft?.id ? 'bg-[rgb(var(--md-secondary-container))] text-[rgb(var(--md-on-secondary-container))]' : 'hover:bg-[rgb(var(--md-surface-container-low))]'"
          :aria-pressed="material.id === draft?.id" :disabled="busy" @click="run(signal => open(material.id, signal))">
          <span class="min-w-0 font-medium">{{ material.title }}</span>
          <span class="shrink-0 text-xs">{{ i18n.t(material.publishedRevision === null ? 'managerDraft' :
            material.publishedRevision === material.revision ? 'managerPublished' : 'materialChanges') }}</span>
        </button>
      </li>
    </ul>
    <p v-else-if="!busy && !draft" class="workspace-hint">{{ i18n.t('materialEmpty') }}</p>

    <form v-if="draft" class="workspace-stack border-t border-[var(--workspace-line)] pt-4" @submit.prevent="save">
      <fieldset class="grid min-w-0 gap-4" :disabled="busy">
        <label class="workspace-field">
          {{ i18n.t('materialTitle') }}
          <input v-model="draft.title" class="input-outlined" required :maxlength="studyMaterialLimits.title" :readonly="!canWrite" />
        </label>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="workspace-field">
            {{ i18n.t('materialEdition') }}
            <input v-model="draft.edition" class="input-outlined" :maxlength="studyMaterialLimits.edition" :readonly="!canWrite" />
          </label>
          <label class="workspace-field">
            {{ i18n.t('materialLanguage') }}
            <select v-model="draft.locale" class="input-outlined" :disabled="!canWrite">
              <option v-for="locale in i18n.supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</option>
            </select>
          </label>
        </div>
        <label class="workspace-field">
          {{ i18n.t('materialUrl') }}
          <input v-model="draft.sourceUrl" class="input-outlined" type="url" pattern="https://.+" :maxlength="studyMaterialLimits.url" :readonly="!canWrite" />
        </label>
        <fieldset v-if="banks.length" class="min-w-0">
          <legend class="text-sm font-semibold">{{ i18n.t('materialLinkedBanks') }}</legend>
          <p class="workspace-hint mb-2">{{ i18n.t('materialBankHelp') }}</p>
          <div class="grid max-h-40 gap-2 overflow-auto text-sm">
            <label v-for="bank in banks" :key="bank.slug" class="flex min-w-0 items-start gap-2 break-words">
              <input v-model="draft.bankSlugs" type="checkbox" :value="bank.slug" class="mt-1"
                :disabled="!canWrite || draft.bankSlugs.length >= studyMaterialLimits.banks && !draft.bankSlugs.includes(bank.slug)" />
              <span class="min-w-0">{{ bank.title }} <small v-if="bank.collectionTitle !== bank.title" class="workspace-hint">· {{ bank.collectionTitle }}</small></span>
            </label>
          </div>
        </fieldset>
        <p v-else class="workspace-hint">{{ i18n.t('materialNoBanks') }}</p>
        <label v-if="canWrite" class="workspace-field">
          {{ i18n.t('materialImport') }}
          <input type="file" accept=".pdf,.txt,.md,.html,.htm,.docx,.xlsx,.xls,.csv,.pptx,.epub,.odt,.ods" class="input-outlined" @change="importFile" />
        </label>
        <template v-if="section">
          <div class="flex flex-wrap items-end gap-2">
            <label class="workspace-field min-w-0 flex-1">
              {{ i18n.t('materialSection') }}
              <select v-model="sectionIndex" class="input-outlined" :disabled="busy">
                <option v-for="(entry, index) in draft.sections" :key="index" :value="index">{{ entry.locator || i18n.t('materialSectionNumber', { n: index + 1 }) }}</option>
              </select>
            </label>
            <button v-if="canWrite" type="button" class="btn-outlined" :disabled="draft.sections.length >= studyMaterialLimits.sections" @click="addSection">{{ i18n.t('materialAddSection') }}</button>
            <button v-if="canWrite && draft.sections.length > 1" type="button" class="btn-text" @click="removeSection">{{ i18n.t('materialRemoveSection') }}</button>
          </div>
          <label class="workspace-field">
            {{ i18n.t('materialLocator') }}
            <input v-model="section.locator" class="input-outlined" :maxlength="studyMaterialLimits.locator" :readonly="!canWrite" />
          </label>
          <label class="workspace-field">
            {{ i18n.t('materialText') }}
            <textarea v-model="section.text" rows="7" class="input-outlined resize-y" :maxlength="studyMaterialLimits.text" :readonly="!canWrite" />
          </label>
        </template>
      </fieldset>
      <p v-if="textLength > studyMaterialLimits.text" role="status" class="workspace-hint">{{ i18n.t('materialTooLong') }}</p>
      <div class="workspace-actions">
        <button v-if="canWrite" class="btn-outlined" type="submit" :disabled="busy || !valid || !dirty">{{ i18n.t('managerSaveDraft') }}</button>
        <button v-if="canPublish && draft.revision !== null && draft.revision !== draft.publishedRevision"
          class="btn-filled" type="button" :disabled="busy || dirty" @click="status('publish')">{{ i18n.t('materialPublish') }}</button>
        <button v-if="canPublish && draft.publishedRevision !== null"
          class="btn-text" type="button" :disabled="busy" @click="status('withdraw')">{{ i18n.t('materialWithdraw') }}</button>
      </div>
    </form>
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" />
  </section>
</template>
