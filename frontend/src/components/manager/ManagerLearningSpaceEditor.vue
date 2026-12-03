<script setup lang="ts">
import { computed, ref } from 'vue'
import { findLocale, lessonLimits, supportedLocales, type LessonWorkspace } from '@exameow/shared'
import { manager, type LearningSpaceForm } from '@/api/manager'
import { useI18nStore } from '@/stores/i18n'
import { useManagerTask } from '@/composables/useManagerTask'
import LearningSourcePicker from './LearningSourcePicker.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'

const props = defineProps<{
  workspace: LessonWorkspace
  collectionId: string
  canWrite: boolean
  canPublish: boolean
  refresh: (signal: AbortSignal) => Promise<void>
}>()
const selected = defineModel<string>('selected', { required: true })
const emit = defineEmits<{ denied: [] }>()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const i18n = useI18nStore()
const draft = ref<LearningSpaceForm>()
const saved = ref('')
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value)
const ready = computed(() => draft.value && draft.value.references.every(ref =>
  props.workspace.materials.some(material => material.id === ref.materialId && material.revision === ref.revision)))

const outline = computed(() => {
  const children = new Map<string | null, LessonWorkspace['spaces']>()
  for (const space of props.workspace.spaces) {
    const list = children.get(space.parentId) ?? []
    list.push(space)
    children.set(space.parentId, list)
  }
  const rows: { space: LessonWorkspace['spaces'][number]; depth: number }[] = []
  const pending = (children.get(null) ?? []).map(space => ({ space, depth: 0 })).reverse()
  while (pending.length) {
    const row = pending.pop()!
    rows.push(row)
    for (const space of [...children.get(row.space.id) ?? []].reverse()) pending.push({ space, depth: row.depth + 1 })
  }
  return rows
})

function create(parentId: string | null) {
  const siblings = props.workspace.spaces.filter(space => space.parentId === parentId)
  const parent = props.workspace.spaces.find(space => space.id === parentId)
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, parentId, title: '',
    locale: parent?.locale ?? i18n.locale, position: Math.max(0, ...siblings.map(space => space.position)) + 1,
    description: '', references: [], revision: null, publishedRevision: null,
  }
  saved.value = ''
  message.value = null
}

async function open(id: string, signal: AbortSignal) {
  const { space } = await manager(signal).learningSpace(id)
  if (signal.aborted) return
  draft.value = space
  saved.value = JSON.stringify(space)
  selected.value = id
}

function save() {
  const space = draft.value
  if (!space || !props.canWrite) return
  void run(async signal => {
    await manager(signal).saveLearningSpace(space)
    await Promise.all([open(space.id, signal), props.refresh(signal)])
  }, 'managerSaved')
}

function status(action: 'publish' | 'withdraw') {
  const space = draft.value
  if (!space || space.revision === null || !props.canPublish || dirty.value) return
  const revision = space.revision
  void run(async signal => {
    await manager(signal).learningSpaceStatus(space.id, revision, action)
    await Promise.all([open(space.id, signal), props.refresh(signal)])
  }, action === 'publish' ? 'managerPublished' : 'learningSpaceWithdrawn')
}
</script>

<template>
  <section class="workspace-panel workspace-stack min-w-0 grid-cols-1">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="workspace-panel-title">{{ i18n.t('learningSpaces') }}</h2>
      <div v-if="canWrite" class="flex flex-wrap gap-2">
        <button type="button" class="btn-outlined" :disabled="busy" @click="create(null)">{{ i18n.t('learningNewSpace') }}</button>
        <button v-if="selected" type="button" class="btn-text" :disabled="busy" @click="create(selected)">{{ i18n.t('learningNewChild') }}</button>
      </div>
    </div>
    <ul v-if="outline.length" class="workspace-result-list">
      <li v-for="{ space, depth } in outline" :key="space.id">
        <button type="button" class="flex w-full items-center justify-between gap-2 rounded-md py-2 pe-2 text-start"
          :style="{ paddingInlineStart: `${Math.min(3, depth * .75) + .5}rem` }"
          :class="{ 'bg-[rgb(var(--md-primary-container))]': selected === space.id }" :aria-pressed="selected === space.id"
          :disabled="busy" :title="space.parentId ? workspace.spaces.find(parent => parent.id === space.parentId)?.title : undefined"
          @click="run(signal => open(space.id, signal))">
          <span class="min-w-0 break-words">{{ space.title }}</span>
          <small class="text-end">{{ findLocale(space.locale)?.nativeName }} · {{ i18n.t(space.publishedRevision === null ? 'managerDraft' : space.publishedRevision === space.revision ? 'managerPublished' : 'materialChanges') }}</small>
        </button>
      </li>
    </ul>
    <form v-if="draft" class="workspace-stack min-w-0 grid-cols-1" @submit.prevent="save">
      <fieldset class="workspace-stack min-w-0 grid-cols-1" :disabled="busy || !canWrite">
        <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">{{ i18n.t('learningSpaceName') }}
          <input v-model="draft.title" class="input-outlined min-w-0" required :maxlength="lessonLimits.title" />
        </label>
        <div class="grid min-w-0 gap-2 sm:grid-cols-3">
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">{{ i18n.t('learningSpaceParent') }}
            <select v-model="draft.parentId" class="input-outlined min-w-0" :disabled="draft.revision !== null">
              <option :value="null">{{ i18n.t('learningSpaceRoot') }}</option>
              <option v-for="{ space } in outline" :key="space.id" :value="space.id">{{ space.title }}</option>
            </select>
          </label>
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">{{ i18n.t('materialLanguage') }}
            <select v-model="draft.locale" class="input-outlined min-w-0">
              <option v-for="locale in supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</option>
            </select>
          </label>
          <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">{{ i18n.t('lessonOrder') }}
            <input v-model.number="draft.position" type="number" min="1" max="9999" required class="input-outlined min-w-0" />
          </label>
        </div>
        <label class="grid min-w-0 grid-cols-1 gap-2 text-sm">{{ i18n.t('learningSpaceOverview') }}
          <textarea v-model="draft.description" class="input-outlined min-w-0" rows="4" :maxlength="lessonLimits.body" />
        </label>
        <LearningSourcePicker :key="draft.id" v-model="draft.references" :materials="workspace.materials" />
      </fieldset>
      <div class="workspace-actions">
        <button v-if="canWrite" type="submit" class="btn-outlined" :disabled="busy || !dirty || !draft.title.trim()">{{ i18n.t('managerSaveDraft') }}</button>
        <button v-if="canPublish && draft.revision !== null && draft.publishedRevision !== draft.revision" type="button" class="btn-filled"
          :disabled="busy || dirty || !ready" @click="status('publish')">{{ i18n.t('learningSpacePublish') }}</button>
        <button v-if="canPublish && draft.publishedRevision !== null" type="button" class="btn-text"
          :disabled="busy || dirty" @click="status('withdraw')">{{ i18n.t('learningSpaceWithdraw') }}</button>
      </div>
    </form>
    <WorkspaceNotice v-if="message" :text="i18n.t(message)" />
  </section>
</template>
